"""Unknown-template Gmail notices: one email per logged row."""

from __future__ import annotations

import json
import time
import uuid
from unittest.mock import MagicMock

from app.services import deliverable_store
from app.services.unknown_template_email import (
    FAILED_DELIVERABLE_COUNT_SQL,
    EmailConfig,
    EmailDeliveryError,
    NoticeCounts,
    build_email,
    default_transport,
    load_email_config,
    notify_unknown_template_job_rows,
    queue_unknown_template_notices,
    send_with_policy,
)


def _config(**overrides) -> EmailConfig:
    values = dict(
        enabled=True,
        smtp_user="sender@gmail.com",
        smtp_password="app-password",
        recipient="alerts@gmail.com",
        timeout_seconds=1,
        max_attempts=3,
        retry_backoff_seconds=0,
        max_claims=4,
        flush_budget_seconds=5,
    )
    values.update(overrides)
    return EmailConfig(**values)


class _Script:
    def __init__(self, events: list) -> None:
        self.events = list(events)
        self.calls: list[tuple[str, str]] = []

    def __call__(self, config: EmailConfig, subject: str, body: str, html_body: str = "") -> None:
        assert config.smtp_password not in subject
        assert config.smtp_password not in body
        assert config.smtp_password not in html_body
        self.calls.append((subject, body))
        if not self.events:
            return
        event = self.events.pop(0)
        if isinstance(event, BaseException):
            raise event


def _send(config: EmailConfig, events: list, *, deadline: float | None = None):
    transport = _Script(events)
    outcome = send_with_policy(
        config=config,
        subject="Unknown deliverable template logged",
        body="File: a.csv",
        transport=transport,
        sleeper=lambda _seconds: None,
        deadline=time.monotonic() + 30 if deadline is None else deadline,
    )
    return outcome, transport.calls


def test_flag_off_ignores_a_configured_gmail_account(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(
        "export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = false;\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))
    monkeypatch.setattr(
        "app.services.unknown_template_email._account_from_settings",
        lambda: ("sender@gmail.com", "app-password", "alerts@gmail.com"),
    )
    config = load_email_config()
    assert config.enabled is False
    assert config.should_notify is False


def test_enabled_flag_uses_gmail_account_and_defaults_the_recipient(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(
        "export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = true;\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))

    class _Settings:
        gmail_smtp_user = "sender@gmail.com"
        gmail_smtp_app_password = "app-password"
        gmail_notify_to = ""

    monkeypatch.setattr("app.config.get_settings", lambda: _Settings())
    config = load_email_config()
    assert config.enabled is True
    assert config.recipient == "sender@gmail.com"
    assert config.recipients == ["sender@gmail.com"]
    assert config.should_notify is True


def test_notify_to_sends_one_message_to_each_listed_address(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(
        "export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = true;\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))

    class _Settings:
        gmail_smtp_user = "sender@gmail.com"
        gmail_smtp_app_password = "app-password"
        gmail_notify_to = "a@gmail.com, b@gmail.com; a@gmail.com nope c@gmail.com"

    monkeypatch.setattr("app.config.get_settings", lambda: _Settings())
    config = load_email_config()
    assert config.recipients == ["a@gmail.com", "b@gmail.com", "c@gmail.com"]
    assert config.should_notify is True

    class _SettingsInvalid:
        gmail_smtp_user = "sender@gmail.com"
        gmail_smtp_app_password = "app-password"
        gmail_notify_to = "nope, also-bad"

    monkeypatch.setattr("app.config.get_settings", lambda: _SettingsInvalid())
    fallback = load_email_config()
    assert fallback.recipients == ["sender@gmail.com"]


def test_one_smtp_send_addresses_every_recipient(monkeypatch) -> None:
    sent = {}

    class _Smtp:
        def __init__(self, *args, **kwargs) -> None:
            del args, kwargs

        def __enter__(self):
            return self

        def __exit__(self, *args) -> None:
            del args

        def ehlo(self) -> None:
            return None

        def starttls(self) -> None:
            return None

        def login(self, user: str, password: str) -> None:
            del user, password

        def send_message(self, message) -> None:
            sent["to"] = message["To"]

    monkeypatch.setattr("app.services.unknown_template_email.smtplib.SMTP", _Smtp)
    default_transport(
        _config(recipient="a@gmail.com, b@gmail.com"),
        "Unknown file: a.csv",
        "File name: a.csv",
        "<p>File name: a.csv</p>",
    )
    assert sent["to"] == "a@gmail.com, b@gmail.com"


def test_missing_password_or_bad_address_does_not_send(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(
        "export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = true;\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))
    monkeypatch.setattr(
        "app.services.unknown_template_email._account_from_settings",
        lambda: ("sender@gmail.com", "", "alerts@gmail.com"),
    )
    assert load_email_config().should_notify is False
    monkeypatch.setattr(
        "app.services.unknown_template_email._account_from_settings",
        lambda: ("not-an-email", "app-password", "alerts@gmail.com"),
    )
    assert load_email_config().should_notify is False


def test_email_body_names_the_row_and_omits_the_password() -> None:
    subject, body, html_body = build_email(
        filename="a.csv",
        created_by="ada",
        job_txn_id="11111111-1111-1111-1111-111111111111",
        counts=NoticeCounts(total_rows=12, distinct_filenames=4, this_filename=3),
    )
    assert subject == "Unknown file: a.csv"
    assert "saved" not in subject
    assert "11111111-1111-1111-1111-111111111111" in body
    assert "a.csv" in body
    assert "Reason" not in body
    assert "not recognized" not in body
    assert "Total unknown deliverable file upload attempts: 12" in body
    assert "Total distinct file names: 4" in body
    assert "Number of a.csv upload attempts: 3" in body
    assert "Running totals" not in body
    assert "Unknown files from this person" not in body
    assert "app-password" not in body
    assert "Total unknown deliverable file upload attempts:" in html_body
    assert "Total distinct file names:" in html_body
    assert "Number of a.csv upload attempts:" in html_body
    assert "Reason" not in html_body
    assert "app-password" not in html_body

    _, _, escaped = build_email(
        filename="<img src=x>",
        created_by="ada",
        job_txn_id="11111111-1111-1111-1111-111111111111",
        counts=NoticeCounts(total_rows=1, distinct_filenames=1, this_filename=1),
    )
    assert "&lt;img src=x&gt;" in escaped
    assert "<img" not in escaped


def test_connection_errors_retry_then_send_once() -> None:
    outcome, calls = _send(
        _config(),
        [EmailDeliveryError("retryable", "connect"), EmailDeliveryError("retryable", "connect")],
    )
    assert outcome.kind == "delivered"
    assert len(calls) == 3


def test_timeout_does_not_send_a_second_copy() -> None:
    outcome, calls = _send(_config(), [EmailDeliveryError("ambiguous", "timeout")])
    assert outcome.kind == "ambiguous"
    assert len(calls) == 1


def test_auth_failure_does_not_retry() -> None:
    outcome, calls = _send(
        _config(),
        [EmailDeliveryError("fatal", "auth_failed"), EmailDeliveryError("retryable", "connect")],
    )
    assert outcome.kind == "fatal"
    assert outcome.detail == "auth_failed"
    assert len(calls) == 1


def test_budget_does_not_send() -> None:
    outcome, calls = _send(_config(), [], deadline=time.monotonic() - 1)
    assert outcome.sent is False
    assert calls == []


def test_counts_read_failed_deliverable_rows_and_do_not_change_the_schema() -> None:
    sql = " ".join(FAILED_DELIVERABLE_COUNT_SQL.lower().split())
    assert "from tbl_deliv_job_trans" in sql
    assert "payload::jsonb->>'status' = 'failed'" in sql
    assert "payload::jsonb->>'type' = 'deliverable'" in sql
    assert "payload::jsonb->>'filename'" in sql
    assert "lower(:filename)" in sql
    for statement in ("create table", "alter table", "insert into", "update ", "delete "):
        assert statement not in sql


def test_logged_fact_payload_stays_unchanged_and_only_unknown_rows_are_queued(monkeypatch) -> None:
    monkeypatch.setattr(deliverable_store, "load_email_config_safe", lambda: _config())
    db = MagicMock()
    notices = deliverable_store.log_failed_deliverable_files(
        db,
        filenames=["Counts Folder/a.csv", "b.xlsx"],
        errors=["This file type is not recognized.", "Study-type validation timed out after 30s."],
        created_by="ada",
    )
    from app.models.db import DelivJobTrans

    jobs = [call.args[0] for call in db.add.call_args_list if isinstance(call.args[0], DelivJobTrans)]
    assert [json.loads(job.payload) for job in jobs] == [
        {"status": "failed", "type": "deliverable", "filename": "a.csv"},
        {"status": "failed", "type": "deliverable", "filename": "b.xlsx"},
    ]
    assert notices == [
        {
            "job_txn_id": str(jobs[0].job_txn_id),
            "filename": "a.csv",
            "created_by": "ada",
            "detail": "This file type is not recognized.",
        },
    ]


def test_disabled_flag_does_not_open_a_session(monkeypatch) -> None:
    monkeypatch.setattr(deliverable_store, "load_email_config_safe", lambda: EmailConfig())
    notices = deliverable_store.log_failed_deliverable_files(
        MagicMock(),
        filenames=["a.csv"],
        errors=["This file type is not recognized."],
        created_by="ada",
    )
    assert notices == []

    def _fail_factory():
        raise AssertionError("database should stay closed while email is off")

    monkeypatch.setattr("app.db.get_session_factory", _fail_factory)
    monkeypatch.setattr("app.services.unknown_template_email.load_email_config_safe", lambda: EmailConfig())
    notify_unknown_template_job_rows(
        [{"job_txn_id": str(uuid.uuid4()), "filename": "a.csv", "created_by": "ada"}]
    )


def test_queue_stays_out_of_the_log_transaction_while_email_is_off(monkeypatch) -> None:
    monkeypatch.setattr("app.services.unknown_template_email.load_email_config_safe", lambda: EmailConfig())
    session = MagicMock()
    queue_unknown_template_notices(
        session,
        [{"job_txn_id": str(uuid.uuid4()), "filename": "a.csv", "created_by": "ada"}],
    )
    session.begin_nested.assert_not_called()


def test_notify_reads_failed_rows_without_writing(monkeypatch) -> None:
    session = MagicMock()
    session.execute.return_value.one.return_value = (2, 1, 2)
    session_maker = MagicMock(return_value=session)
    monkeypatch.setattr("app.db.get_session_factory", lambda: session_maker)
    monkeypatch.setattr("app.services.unknown_template_email.load_email_config_safe", lambda: _config())
    sent: list[str] = []
    notify_unknown_template_job_rows(
        [{"job_txn_id": str(uuid.uuid4()), "filename": "a.csv", "created_by": "ada"}],
        transport=lambda config, subject, body, html_body="": sent.append(subject),
    )
    session_maker.assert_called_once()
    sql = " ".join(str(session.execute.call_args[0][0]).lower().split())
    assert "from tbl_deliv_job_trans" in sql
    assert "create table" not in sql
    session.commit.assert_not_called()
    session.rollback.assert_called()
    session.close.assert_called_once()
    assert sent == ["Unknown file: a.csv"]


def test_mail_outage_does_not_fail_the_log(monkeypatch) -> None:
    monkeypatch.setattr("app.services.unknown_template_email.load_email_config_safe", lambda: _config())
    monkeypatch.setattr("app.db.get_session_factory", lambda: (_ for _ in ()).throw(RuntimeError("database down")))
    notify_unknown_template_job_rows(
        [{"job_txn_id": str(uuid.uuid4()), "filename": "a.csv", "created_by": "ada"}]
    )
