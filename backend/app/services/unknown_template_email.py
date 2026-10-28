"""One email per user upload of unknown deliverable templates.

The on/off switch is UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED in
frontend/src/lib/featureFlags.js. The mailbox is
UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER, either "gmail" or "outlook".
Only the selected provider is used.

Gmail reads GMAIL_SMTP_USER, GMAIL_SMTP_APP_PASSWORD, and GMAIL_NOTIFY_TO.
Outlook reads OUTLOOK_SMTP_USER, OUTLOOK_SMTP_PASSWORD, and OUTLOOK_NOTIFY_TO
and sends through smtp.office365.com. A notify list may contain several
addresses, separated by commas. Request bodies cannot enable mail, choose
the provider, or choose the recipients.

A filename is emailed once per user. A later upload from that user omits
filenames already emailed to the notice list, including when those files
are mixed with new ones. The same filename from another user is a separate
notice. This module does not create or change database tables. It records a
notified flag on the logged row after the message is accepted. Connection
failures are retried inside the request. A timeout after the message may
already have been accepted is not retried.
"""

from __future__ import annotations

import html
import logging
import re
import smtplib
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Callable

from sqlalchemy import text
from sqlalchemy.orm import Session
from app.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

_FLAG_RE = re.compile(
    r"export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED\s*=\s*(true|false)\s*;"
)
_PROVIDER_RE = re.compile(
    r"""export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER\s*=\s*["'](gmail|outlook)["']\s*;"""
)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_SMTP_HOSTS = {
    "gmail": "smtp.gmail.com",
    "outlook": "smtp.office365.com",
}
_SMTP_PORT = 587
_TIMEOUT_SECONDS = 20.0
_GMT8 = timezone(timedelta(hours=8))
_MAX_ATTEMPTS = 3
_BACKOFF_SECONDS = 1.0
_MAX_CLAIMS = 4
_FLUSH_BUDGET_SECONDS = 45.0

ALREADY_NOTIFIED_FILENAMES_SQL = """
SELECT lower(djt.payload::jsonb->>'filename')
FROM tbl_deliv_job_trans djt
WHERE djt.payload::jsonb->>'status' = 'failed'
  AND djt.payload::jsonb->>'type' = 'deliverable'
  AND djt.payload::jsonb->>'notified' = 'true'
  AND lower(btrim(coalesce(djt.created_by, ''))) = lower(:created_by)
"""

MARK_NOTIFIED_SQL = """
UPDATE tbl_deliv_job_trans
SET payload = (COALESCE(payload, '{}')::jsonb || '{"notified": true}'::jsonb)::text
WHERE job_txn_id::text = ANY(:job_txn_ids)
"""

_EXCLUDED_ERROR_FRAGMENTS = (
    "timed out",
    "timeout",
    "not allowed",
    "not supported",
    "not a supported",
    "database",
    "storage is unavailable",
    "could not read",
    "could not parse",
    "no plottable",
    "universal count template",
    "upload slot was not processed",
)

Transport = Callable[["EmailConfig", str, str, str], None]
Sleeper = Callable[[float], None]


class EmailDeliveryError(Exception):
    def __init__(self, kind: str, detail: str) -> None:
        super().__init__(detail)
        self.kind = kind
        self.detail = detail


@dataclass(frozen=True)
class EmailConfig:
    enabled: bool = False
    provider: str = ""
    smtp_user: str = ""
    smtp_password: str = ""
    recipient: str = ""
    timeout_seconds: float = _TIMEOUT_SECONDS
    max_attempts: int = _MAX_ATTEMPTS
    retry_backoff_seconds: float = _BACKOFF_SECONDS
    max_claims: int = _MAX_CLAIMS
    flush_budget_seconds: float = _FLUSH_BUDGET_SECONDS

    @property
    def recipients(self) -> list[str]:
        return recipient_list(self.recipient)

    @property
    def should_notify(self) -> bool:
        return bool(
            self.enabled
            and self.provider in _SMTP_HOSTS
            and _valid_email(self.smtp_user)
            and self.smtp_password
            and self.recipients
        )


@dataclass(frozen=True)
class SendOutcome:
    kind: str
    detail: str
    sent: bool


def _valid_email(value: str) -> bool:
    return bool(_EMAIL_RE.match(str(value or "").strip()))


def recipient_list(value: str) -> list[str]:
    """Valid addresses from a comma, semicolon, or space separated list."""
    seen: list[str] = []
    known: set[str] = set()
    for part in re.split(r"[,;\s]+", str(value or "").strip()):
        email = part.strip()
        if not email:
            continue
        key = email.lower()
        if not _valid_email(email):
            logger.warning("Unknown-template email skipped an invalid address.")
            continue
        if key in known:
            continue
        known.add(key)
        seen.append(email)
    return seen


def parse_email_enabled(source: str) -> bool:
    enabled, _provider = parse_email_flags(source)
    return enabled


def parse_email_flags(source: str) -> tuple[bool, str]:
    match = _FLAG_RE.search(source)
    if not match:
        raise ValueError("UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED is missing from feature flags.")
    provider_match = _PROVIDER_RE.search(source)
    if not provider_match:
        raise ValueError(
            'UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER must be "gmail" or "outlook".'
        )
    return match.group(1) == "true", provider_match.group(1)


def feature_flags_path() -> Path | None:
    import os

    candidates: list[Path] = []
    configured = os.environ.get("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", "").strip()
    if configured:
        candidates.append(Path(configured))
    candidates.append(Path("/app/featureFlags.js"))
    repo_root = Path(__file__).resolve().parents[3]
    candidates.append(repo_root / "frontend" / "src" / "lib" / "featureFlags.js")
    for path in candidates:
        if path.is_file():
            return path
    return None


def _account_value(settings: Any, attr: str, env_name: str) -> str:
    import os

    configured = str(getattr(settings, attr, "") or "").strip()
    if configured:
        return configured
    return str(os.environ.get(env_name, "") or "").strip()


def _account_from_settings(provider: str) -> tuple[str, str, str]:
    from app.config import get_settings

    settings = get_settings()
    if provider == "outlook":
        return (
            _account_value(settings, "outlook_smtp_user", "OUTLOOK_SMTP_USER"),
            _account_value(settings, "outlook_smtp_password", "OUTLOOK_SMTP_PASSWORD"),
            _account_value(settings, "outlook_notify_to", "OUTLOOK_NOTIFY_TO"),
        )
    return (
        _account_value(settings, "gmail_smtp_user", "GMAIL_SMTP_USER"),
        _account_value(settings, "gmail_smtp_app_password", "GMAIL_SMTP_APP_PASSWORD"),
        _account_value(settings, "gmail_notify_to", "GMAIL_NOTIFY_TO"),
    )


def load_email_config() -> EmailConfig:
    path = feature_flags_path()
    enabled, provider = parse_email_flags(path.read_text(encoding="utf-8")) if path else (False, "")
    try:
        user, password, recipient = _account_from_settings(provider)
    except Exception:
        logger.warning("Unknown-template notice settings could not be read.", exc_info=True)
        user, password, recipient = "", "", ""
    if not _valid_email(user):
        user = ""
    recipients = recipient_list(recipient) or recipient_list(user)
    return EmailConfig(
        enabled=enabled,
        provider=provider if provider in _SMTP_HOSTS else "",
        smtp_user=user,
        smtp_password=password,
        recipient=", ".join(recipients),
    )


def load_email_config_safe() -> EmailConfig:
    try:
        return load_email_config()
    except Exception:
        logger.warning("Unknown-template email config could not be read; notices stay off.", exc_info=True)
        return EmailConfig()


def is_unknown_deliverable_template_error(error: str | None) -> bool:
    text_value = str(error or "").strip().lower()
    if not text_value:
        return False
    if any(fragment in text_value for fragment in _EXCLUDED_ERROR_FRAGMENTS):
        return False
    from app.deliverable.template_offer import is_no_extractor_message

    return is_no_extractor_message(text_value)


def clip(value: str | None, limit: int) -> str:
    cleaned = []
    for char in str(value or ""):
        cleaned.append(char if char.isprintable() else " ")
    return " ".join("".join(cleaned).split())[:limit]


def plain(value: str | None, limit: int) -> str:
    return clip(value, limit) or "unknown"


def _row(label: str, value: str) -> str:
    return f"  {label}: {value}"


def _notice_when(moment: datetime | None = None) -> tuple[str, str]:
    """Body timestamp with GMT+8 and UTC, plus the GMT+8 calendar date for the subject."""
    current = moment or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    utc = current.astimezone(timezone.utc)
    local = current.astimezone(_GMT8)
    when = f"{local.strftime('%Y-%m-%d %H:%M')} GMT+8 ({utc.strftime('%Y-%m-%d %H:%M')} UTC)"
    return when, local.strftime("%Y-%m-%d")


def _file_count_label(count: int) -> str:
    return "1 File" if count == 1 else f"{count} Files"

def database_environment(environment: str | None) -> str | None:
    normalized = str(environment or "").strip().upper()
    return normalized if normalized in {"DEV", "UAT", "TEST", "PROD"} else None

def build_email(
    *,
    filenames: list[str],
    created_by: str | None,
) -> tuple[str, str, str]:
    when, uploaded_on = _notice_when()
    names = [plain(name, 180) for name in filenames if str(name or "").strip()]
    if not names:
        names = ["unknown"]
    person = plain(created_by or "unknown", 80)

    environment = database_environment(settings.database_environment)
    env_label = f"({environment})" if environment else ""
    subject = (
        f"Ingestify{env_label}: Unaccounted Template was Uploaded | "
        f"{_file_count_label(len(names))} | {person} | {uploaded_on}"
    )
    text_body = "\n".join(
        [
            "These deliverable templates are unknown and have no parser.",
            "",
            _row("Uploaded by", person),
            _row("When", when),
            _row("Files in this upload", str(len(names))),
            "",
            *[f"  - {name}" for name in names],
        ]
    )
    html_body = _email_html(filenames=names, person=person, when=when)
    return subject, text_body, html_body


def _email_html(*, filenames: list[str], person: str, when: str) -> str:
    def cell(value: str, *, label: bool = False) -> str:
        weight = "600" if label else "400"
        color = "#52606d" if label else "#1f2933"
        return (
            f'<td style="padding:7px 16px 7px 0;font-weight:{weight};color:{color};'
            f'vertical-align:top">{html.escape(value)}</td>'
        )

    def pair(label: str, value: str) -> str:
        return f"<tr>{cell(label, label=True)}{cell(value)}</tr>"

    items = "".join(f"<li>{html.escape(name)}</li>" for name in filenames)
    rows = "".join(
        [
            pair("Uploaded by", person),
            pair("When", when),
            pair("Files in this upload", str(len(filenames))),
        ]
    )
    return f"""\
<div style="font-family:Segoe UI,Arial,sans-serif;color:#1f2933;max-width:640px;line-height:1.45">
  <p style="margin:0 0 16px">These deliverable templates are unknown and have no parser.</p>
  <table style="border-collapse:collapse;margin:0 0 18px">{rows}</table>
  <ul style="margin:0;padding-left:18px">{items}</ul>
</div>
"""


def classify_exception(exc: BaseException) -> str:
    if isinstance(exc, EmailDeliveryError):
        return exc.kind
    if isinstance(exc, (TimeoutError, smtplib.SMTPServerDisconnected)):
        return "ambiguous"
    if isinstance(exc, (smtplib.SMTPAuthenticationError, smtplib.SMTPRecipientsRefused, smtplib.SMTPSenderRefused)):
        return "fatal"
    if isinstance(exc, (ConnectionError, smtplib.SMTPConnectError)):
        return "retryable"
    if isinstance(exc, OSError):
        return "retryable"
    return "ambiguous"


def send_with_policy(
    *,
    config: EmailConfig,
    subject: str,
    body: str,
    html_body: str = "",
    transport: Transport,
    sleeper: Sleeper,
    deadline: float,
) -> SendOutcome:
    last = SendOutcome(kind="fatal", detail="not_sent", sent=False)
    for attempt in range(config.max_attempts):
        if time.monotonic() >= deadline:
            return SendOutcome(kind="retryable", detail="budget", sent=last.sent)
        try:
            transport(config, subject, body, html_body)
        except Exception as exc:
            kind = classify_exception(exc)
            detail = exc.detail if isinstance(exc, EmailDeliveryError) else type(exc).__name__
            last = SendOutcome(kind=kind, detail=detail, sent=True)
            if kind != "retryable":
                return last
        else:
            return SendOutcome(kind="delivered", detail="sent", sent=True)
        if attempt + 1 < config.max_attempts and config.retry_backoff_seconds:
            sleeper(config.retry_backoff_seconds * (attempt + 1))
    return last


def default_transport(config: EmailConfig, subject: str, body: str, html_body: str = "") -> None:
    targets = config.recipients
    if not targets:
        raise EmailDeliveryError("fatal", "no_recipient")
    message = EmailMessage()
    message["From"] = config.smtp_user
    message["To"] = ", ".join(targets)
    message["Subject"] = subject
    message.set_content(body)
    if html_body:
        message.add_alternative(html_body, subtype="html")
    try:
        host = _SMTP_HOSTS.get(config.provider)
        if not host:
            raise EmailDeliveryError("fatal", "provider")
        with smtplib.SMTP(host, _SMTP_PORT, timeout=config.timeout_seconds) as smtp:
            smtp.ehlo()
            smtp.starttls()
            smtp.ehlo()
            smtp.login(config.smtp_user, config.smtp_password)
            smtp.send_message(message)
    except smtplib.SMTPAuthenticationError as exc:
        raise EmailDeliveryError("fatal", "auth_failed") from exc
    except (TimeoutError, smtplib.SMTPServerDisconnected) as exc:
        raise EmailDeliveryError("ambiguous", type(exc).__name__) from exc
    except (ConnectionError, smtplib.SMTPConnectError, OSError) as exc:
        raise EmailDeliveryError("retryable", type(exc).__name__) from exc
    except smtplib.SMTPException as exc:
        raise EmailDeliveryError("fatal", type(exc).__name__) from exc


def group_upload_notices(notices: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """One group per user. Each filename is listed once for that upload."""
    groups: list[dict[str, Any]] = []
    index_by_user: dict[str, dict[str, Any]] = {}
    for notice in notices or []:
        filename = str(notice.get("filename") or "").strip()
        if not filename:
            continue
        created_by = str(notice.get("created_by") or "").strip()
        group = index_by_user.get(created_by.lower())
        if group is None:
            group = {"created_by": created_by, "files": [], "by_name": {}}
            index_by_user[created_by.lower()] = group
            groups.append(group)
        file_key = filename.lower()
        existing = group["by_name"].get(file_key)
        if existing is None:
            existing = {"filename": filename, "key": file_key, "job_txn_ids": []}
            group["by_name"][file_key] = existing
            group["files"].append(existing)
        job_txn_id = str(notice.get("job_txn_id") or "").strip()
        if job_txn_id and job_txn_id not in existing["job_txn_ids"]:
            existing["job_txn_ids"].append(job_txn_id)
    for group in groups:
        group.pop("by_name", None)
    return groups


def already_notified_filenames(session: Session, created_by: str) -> set[str] | None:
    """Filenames already emailed for this user. None means the lookup failed."""
    try:
        rows = session.execute(
            text(ALREADY_NOTIFIED_FILENAMES_SQL),
            {"created_by": created_by},
        ).scalars().all()
    except Exception:
        logger.warning("Unknown-template email history could not be read.", exc_info=True)
        try:
            session.rollback()
        except Exception:
            logger.warning("Unknown-template email session could not be rolled back.", exc_info=True)
        return None
    return {str(row or "").strip().lower() for row in rows if str(row or "").strip()}


def mark_notified(session: Session, job_txn_ids: list[str]) -> None:
    """Remember filenames that were accepted for this user so they are not emailed again."""
    ids = []
    seen: set[str] = set()
    for job_txn_id in job_txn_ids:
        if not _UUID_RE.match(job_txn_id) or job_txn_id in seen:
            continue
        seen.add(job_txn_id)
        ids.append(job_txn_id)
    if not ids:
        return
    session.execute(text(MARK_NOTIFIED_SQL), {"job_txn_ids": ids})
    session.commit()


def queue_unknown_template_notices(session: Session, notices: list[dict[str, Any]] | None) -> None:
    """Mail is sent after the log commits. Nothing is written beside tbl_deliv_job_trans."""
    del session, notices


def _flush_notices(
    config: EmailConfig,
    notices: list[dict[str, Any]],
    *,
    session_factory: Callable[[], Session],
    transport: Transport,
    sleeper: Sleeper,
) -> None:
    groups = group_upload_notices(notices)
    if not groups:
        return
    session = session_factory()
    try:
        deadline = time.monotonic() + config.flush_budget_seconds
        for group in groups:
            if time.monotonic() + config.timeout_seconds > deadline:
                break
            created_by = str(group["created_by"])
            already = already_notified_filenames(session, created_by)
            if already is None:
                continue
            fresh = [item for item in group["files"] if item["key"] not in already]
            if not fresh:
                continue
            subject, body, html_body = build_email(
                filenames=[item["filename"] for item in fresh],
                created_by=created_by,
            )
            try:
                outcome = send_with_policy(
                    config=config,
                    subject=subject,
                    body=body,
                    html_body=html_body,
                    transport=transport,
                    sleeper=sleeper,
                    deadline=deadline,
                )
            except Exception:
                logger.warning("Unknown-template email failed for %s.", created_by or "unknown")
                break
            if outcome.kind in {"delivered", "ambiguous"}:
                try:
                    mark_notified(
                        session,
                        [job_id for item in fresh for job_id in item["job_txn_ids"]],
                    )
                except Exception:
                    logger.warning(
                        "Unknown-template email was sent but the filenames could not be remembered.",
                        exc_info=True,
                    )
            if outcome.kind in {"ambiguous", "retryable", "fatal"}:
                break
    finally:
        try:
            session.rollback()
        except Exception:
            pass
        session.close()


def notify_unknown_template_job_rows(
    notices: list[dict[str, Any]] | None = None,
    *,
    session_factory: Callable[[], Session] | None = None,
    transport: Transport | None = None,
    sleeper: Sleeper | None = None,
) -> None:
    """Send pending unknown-template emails. Never raises into the upload path."""
    config = load_email_config_safe()
    if not config.should_notify:
        return
    try:
        factory = session_factory
        if factory is None:
            from app.db import get_session_factory

            # get_session_factory() is a sessionmaker. Calling that opens a Session.
            factory = get_session_factory()
        _flush_notices(
            config,
            list(notices or []),
            session_factory=factory,
            transport=transport or default_transport,
            sleeper=sleeper or time.sleep,
        )
    except Exception:
        logger.warning("Unknown-template email was not sent.", exc_info=True)
