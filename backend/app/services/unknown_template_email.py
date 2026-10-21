"""One email per unknown-template row logged on tbl_deliv_job_trans.

The on/off switch is UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED in
frontend/src/lib/featureFlags.js. The Gmail account is read from the
environment (GMAIL_SMTP_USER, GMAIL_SMTP_APP_PASSWORD, GMAIL_NOTIFY_TO).
GMAIL_NOTIFY_TO may list several addresses, separated by commas. Request
bodies cannot enable mail or choose the recipients.

Totals are read from tbl_deliv_job_trans. This module does not create or
change database tables. Connection failures are retried inside the request.
A timeout after the message may already have been accepted is not retried.
"""

from __future__ import annotations

import html
import logging
import re
import smtplib
import time
from dataclasses import dataclass
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Callable

from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

_FLAG_RE = re.compile(
    r"export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED\s*=\s*(true|false)\s*;"
)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_SMTP_HOST = "smtp.gmail.com"
_SMTP_PORT = 587
_TIMEOUT_SECONDS = 20.0
_MAX_ATTEMPTS = 3
_BACKOFF_SECONDS = 1.0
_MAX_CLAIMS = 4
_FLUSH_BUDGET_SECONDS = 45.0

FAILED_DELIVERABLE_COUNT_SQL = """
SELECT
    count(*)::int,
    count(DISTINCT lower(djt.payload::jsonb->>'filename'))::int,
    count(*) FILTER (
        WHERE lower(djt.payload::jsonb->>'filename') = lower(:filename)
    )::int
FROM tbl_deliv_job_trans djt
WHERE djt.payload::jsonb->>'status' = 'failed'
  AND djt.payload::jsonb->>'type' = 'deliverable'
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
    match = _FLAG_RE.search(source)
    if not match:
        raise ValueError("UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED is missing from feature flags.")
    return match.group(1) == "true"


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


def _account_from_settings() -> tuple[str, str, str]:
    from app.config import get_settings

    settings = get_settings()
    user = str(settings.gmail_smtp_user or "").strip()
    password = str(settings.gmail_smtp_app_password or "").strip()
    recipient = str(settings.gmail_notify_to or "").strip()
    return user, password, recipient


def load_email_config() -> EmailConfig:
    path = feature_flags_path()
    enabled = parse_email_enabled(path.read_text(encoding="utf-8")) if path else False
    try:
        user, password, recipient = _account_from_settings()
    except Exception:
        logger.warning("Gmail notice settings could not be read.", exc_info=True)
        user, password, recipient = "", "", ""
    if not _valid_email(user):
        user = ""
    recipients = recipient_list(recipient) or recipient_list(user)
    return EmailConfig(
        enabled=enabled,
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


@dataclass(frozen=True)
class NoticeCounts:
    total_rows: int = 0
    distinct_filenames: int = 0
    this_filename: int = 0


def _row(label: str, value: str) -> str:
    return f"  {label}: {value}"


def _count_lines(counts: NoticeCounts | None, file_name: str) -> list[tuple[str, str]]:
    if counts is None:
        return []
    return [
        ("Total unknown deliverable file upload attempts", str(counts.total_rows)),
        ("Total distinct file names", str(counts.distinct_filenames)),
        (f"Number of {file_name} upload attempts", str(counts.this_filename)),
    ]


def build_email(
    *,
    filename: str,
    created_by: str | None,
    job_txn_id: str,
    counts: NoticeCounts | None = None,
) -> tuple[str, str, str]:
    from datetime import datetime, timezone

    when = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    file_name = plain(filename, 180)
    person = plain(created_by or "unknown", 80)
    row_id = plain(job_txn_id, 80)
    short_name = plain(filename, 60)
    subject = f"Unknown file: {short_name}"
    count_lines = _count_lines(counts, file_name)
    text_counts = (
        ["The totals could not be read."]
        if not count_lines
        else [_row(label, value) for label, value in count_lines]
    )
    text_body = "\n".join(
        [
            "Unknown deliverable file upload attempt",
            "",
            "This file does not match a known template.",
            "",
            "Details:",
            _row("File name", file_name),
            _row("Uploaded by", person),
            _row("When", when),
            _row("Saved record", row_id),
            "",
            *text_counts,
        ]
    )
    html_body = _email_html(
        file_name=file_name,
        person=person,
        when=when,
        row_id=row_id,
        count_lines=count_lines,
    )
    return subject, text_body, html_body


def _email_html(
    *,
    file_name: str,
    person: str,
    when: str,
    row_id: str,
    count_lines: list[tuple[str, str]],
) -> str:
    def cell(text: str, *, label: bool = False, strong: bool = False) -> str:
        weight = "600" if label or strong else "400"
        color = "#52606d" if label else "#1f2933"
        return (
            f'<td style="padding:7px 16px 7px 0;font-weight:{weight};color:{color};'
            f'vertical-align:top">{html.escape(text)}</td>'
        )

    def pair(label: str, value: str, *, strong: bool = False) -> str:
        return f"<tr>{cell(label, label=True)}{cell(value, strong=strong)}</tr>"

    rows = "".join(
        [
            pair("File name", file_name),
            pair("Uploaded by", person),
            pair("When", when),
            pair("Saved record", row_id),
        ]
    )
    if count_lines:
        totals = "".join(pair(f"{label}:", value, strong=True) for label, value in count_lines)
        counts_block = f'<table style="border-collapse:collapse">{totals}</table>'
    else:
        counts_block = '<p style="margin:0;color:#52606d">The totals could not be read.</p>'
    return f"""\
<div style="font-family:Segoe UI,Arial,sans-serif;color:#1f2933;max-width:640px;line-height:1.45">
  <h2 style="margin:0 0 8px;font-size:18px">Unknown file</h2>
  <p style="margin:0 0 16px">This file does not match a known template.</p>
  <h3 style="margin:0 0 8px;font-size:14px">This file</h3>
  <table style="border-collapse:collapse;margin:0 0 18px">{rows}</table>
  {counts_block}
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
        with smtplib.SMTP(_SMTP_HOST, _SMTP_PORT, timeout=config.timeout_seconds) as smtp:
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


def notice_counts(session: Session, filename: str) -> NoticeCounts | None:
    """Failed deliverable rows currently stored on tbl_deliv_job_trans."""
    try:
        row = session.execute(
            text(FAILED_DELIVERABLE_COUNT_SQL),
            {"filename": filename or ""},
        ).one()
    except Exception:
        logger.warning("Unknown-template email counts could not be read.", exc_info=True)
        try:
            session.rollback()
        except Exception:
            logger.warning("Unknown-template email session could not be rolled back.", exc_info=True)
        return None
    return NoticeCounts(
        total_rows=int(row[0] or 0),
        distinct_filenames=int(row[1] or 0),
        this_filename=int(row[2] or 0),
    )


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
    pending = [notice for notice in notices if str(notice.get("filename") or "").strip()]
    if not pending:
        return
    session = session_factory()
    try:
        deadline = time.monotonic() + config.flush_budget_seconds
        for notice in pending:
            if time.monotonic() + config.timeout_seconds > deadline:
                break
            filename = str(notice.get("filename") or "")
            job_txn_id = str(notice.get("job_txn_id") or "")
            counts = notice_counts(session, filename)
            subject, body, html_body = build_email(
                filename=filename,
                created_by=notice.get("created_by"),
                job_txn_id=job_txn_id,
                counts=counts,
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
                logger.warning("Unknown-template email failed for %s.", job_txn_id)
                break
            if outcome.kind == "ambiguous":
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
