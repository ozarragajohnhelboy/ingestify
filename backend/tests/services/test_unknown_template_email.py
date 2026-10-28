"""Unknown-template notices: one email per user upload, through Gmail or Outlook."""

from __future__ import annotations

import json
import smtplib
import time
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest

from app.services import unknown_template_email
from app.services import deliverable_store
from app.services.unknown_template_email import (
    ALREADY_NOTIFIED_FILENAMES_SQL,
    MARK_NOTIFIED_SQL,
    EmailConfig,
    EmailDeliveryError,
    _notice_when,
    build_email,
    classify_exception,
    database_environment,
    default_transport,
    group_upload_notices,
    load_email_config,
    load_email_config_safe,
    notify_unknown_template_job_rows,
    is_unknown_deliverable_template_error,
    parse_email_enabled,
    parse_email_flags,
    queue_unknown_template_notices,
    send_with_policy,
)


@pytest.fixture(autouse=True)
def _clear_database_environment(monkeypatch) -> None:
    """Keep tests independent from a developer's local deployment label."""
    monkeypatch.setattr(unknown_template_email.settings, "database_environment", "")


def _config(**overrides) -> EmailConfig:
    values = dict(
        enabled=True,
        provider="gmail",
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


def _flags(*, enabled: bool, provider: str = "gmail") -> str:
    value = "true" if enabled else "false"
    return (
        f"export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = {value};\n"
        f'export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER = "{provider}";\n'
    )


def _notice(filename: str, created_by: str, job_txn_id: str | None = None) -> dict[str, str]:
    return {
        "job_txn_id": job_txn_id or str(uuid.uuid4()),
        "filename": filename,
        "created_by": created_by,
    }


def _history_session(already: list[str]):
    session = MagicMock()

    def execute(statement, params=None):
        del params
        sql = " ".join(str(statement).lower().split())
        result = MagicMock()
        if sql.startswith("select"):
            result.scalars.return_value.all.return_value = list(already)
        return result

    session.execute.side_effect = execute
    return session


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
    flags.write_text(_flags(enabled=False), encoding="utf-8")
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))
    monkeypatch.setattr(
        "app.services.unknown_template_email._account_from_settings",
        lambda _provider: ("sender@gmail.com", "app-password", "alerts@gmail.com"),
    )
    config = load_email_config()
    assert config.enabled is False
    assert config.should_notify is False


def test_enabled_flag_uses_gmail_account_and_defaults_the_recipient(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(_flags(enabled=True), encoding="utf-8")
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))

    class _Settings:
        gmail_smtp_user = "sender@gmail.com"
        gmail_smtp_app_password = "app-password"
        gmail_notify_to = ""
        outlook_smtp_user = "sender@company.com"
        outlook_smtp_password = "outlook-password"
        outlook_notify_to = "alerts@company.com"

    monkeypatch.setattr("app.config.get_settings", lambda: _Settings())
    config = load_email_config()
    assert config.enabled is True
    assert config.provider == "gmail"
    assert config.smtp_user == "sender@gmail.com"
    assert config.smtp_password == "app-password"
    assert config.recipient == "sender@gmail.com"
    assert config.recipients == ["sender@gmail.com"]
    assert config.should_notify is True


def test_notify_to_sends_one_message_to_each_listed_address(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(_flags(enabled=True), encoding="utf-8")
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
        def __init__(self, host, port, timeout=None) -> None:
            sent["host"] = host
            sent["port"] = port
            del timeout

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
    assert sent["host"] == "smtp.gmail.com"
    assert sent["port"] == 587
    assert sent["to"] == "a@gmail.com, b@gmail.com"


def test_missing_password_or_bad_address_does_not_send(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(_flags(enabled=True), encoding="utf-8")
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))
    monkeypatch.setattr(
        "app.services.unknown_template_email._account_from_settings",
        lambda _provider: ("sender@gmail.com", "", "alerts@gmail.com"),
    )
    assert load_email_config().should_notify is False
    monkeypatch.setattr(
        "app.services.unknown_template_email._account_from_settings",
        lambda _provider: ("not-an-email", "app-password", "alerts@gmail.com"),
    )
    assert load_email_config().should_notify is False


def test_when_includes_gmt8_and_utc() -> None:
    when, uploaded_on = _notice_when(datetime(2026, 10, 22, 18, 54, tzinfo=timezone.utc))
    assert when == "2026-10-23 02:54 GMT+8 (2026-10-22 18:54 UTC)"
    assert uploaded_on == "2026-10-23"


def _expected_subject(created_by: str, file_count: int) -> str:
    uploaded_on = datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d")
    label = "1 File" if file_count == 1 else f"{file_count} Files"
    return f"Ingestify: Unaccounted Template was Uploaded | {label} | {created_by} | {uploaded_on}"


def test_parse_email_flags_validates_required_flags() -> None:
    with pytest.raises(ValueError, match="ENABLED is missing"):
        parse_email_flags("")

    enabled_flag_only = "export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = true;"
    with pytest.raises(ValueError, match="PROVIDER must be"):
        parse_email_flags(enabled_flag_only)

    assert parse_email_enabled(_flags(enabled=False)) is False


@pytest.mark.parametrize(
    ("configured_environment", "expected_environment"),
    [
        ("DEV", "DEV"),
        (" uat ", "UAT"),
        ("test", "TEST"),
        ("Prod", "PROD"),
        ("staging", None),
        ("", None),
        (None, None),
    ],
)
def test_database_environment_accepts_only_known_labels(
    configured_environment: str | None,
    expected_environment: str | None,
) -> None:
    assert database_environment(configured_environment) == expected_environment


def test_email_subject_uses_configured_database_environment(monkeypatch) -> None:
    monkeypatch.setattr(unknown_template_email.settings, "database_environment", "PROD")

    subject, _, _ = build_email(filenames=["a.csv"], created_by="ada")

    assert subject.startswith("Ingestify(PROD):")


@pytest.mark.parametrize(
    ("exception", "expected_kind"),
    [
        (TimeoutError("timeout"), "ambiguous"),
        (smtplib.SMTPServerDisconnected("disconnected"), "ambiguous"),
        (smtplib.SMTPAuthenticationError(535, b"bad credentials"), "fatal"),
        (smtplib.SMTPRecipientsRefused({}), "fatal"),
        (smtplib.SMTPSenderRefused(550, b"sender refused", "sender@example.com"), "fatal"),
        (ConnectionError("offline"), "retryable"),
        (smtplib.SMTPConnectError(421, b"connect failed"), "retryable"),
        (OSError("network error"), "retryable"),
        (ValueError("unexpected"), "ambiguous"),
    ],
)
def test_classify_exception_maps_smtp_and_network_errors(exception, expected_kind) -> None:
    assert classify_exception(exception) == expected_kind


def test_empty_notice_inputs_and_naive_timestamp_are_handled(monkeypatch) -> None:
    when, uploaded_on = _notice_when(datetime(2026, 10, 22, 18, 54))
    assert when == "2026-10-23 02:54 GMT+8 (2026-10-22 18:54 UTC)"
    assert uploaded_on == "2026-10-23"

    subject, body, html_body = build_email(filenames=[], created_by=None)
    assert "unknown" in subject
    assert "- unknown" in body
    assert "unknown" in html_body
    assert is_unknown_deliverable_template_error(None) is False


def test_upload_notice_grouping_skips_blank_filenames() -> None:
    assert group_upload_notices([_notice("  ", "ada")]) == []


def test_default_transport_rejects_missing_recipient() -> None:
    with pytest.raises(EmailDeliveryError) as exc_info:
        default_transport(_config(recipient=""), "subject", "body")

    assert exc_info.value.detail == "no_recipient"


def test_default_transport_rejects_unknown_provider() -> None:
    with pytest.raises(EmailDeliveryError) as exc_info:
        default_transport(_config(provider="unknown"), "subject", "body")

    assert exc_info.value.detail == "provider"


def test_email_body_lists_the_upload_and_omits_the_password(monkeypatch) -> None:
    # Keep this test independent of a developer's local .env setting.
    monkeypatch.setattr(unknown_template_email.settings, "database_environment", "")
    subject, body, html_body = build_email(
        filenames=["a.csv", "b.xlsx"],
        created_by="ada",
    )
    assert subject == _expected_subject("ada", 2)
    assert "a.csv" in body
    assert "b.xlsx" in body
    assert "Uploaded by: ada" in body
    assert "Files in this upload: 2" in body
    assert "GMT+8" in body
    assert "UTC" in body
    assert "have no parser" in body
    assert "Unknown deliverable template upload" not in body
    assert "Unknown deliverable template upload" not in html_body
    assert "Reason" not in body
    assert "not recognized" not in body
    assert "app-password" not in body
    assert body.lower().count("a.csv") == 1
    assert "a.csv" in html_body
    assert "b.xlsx" in html_body
    assert "GMT+8" in html_body
    assert "app-password" not in html_body

    one_subject, one_body, _one_html = build_email(filenames=["a.csv"], created_by="ada")
    assert one_subject == _expected_subject("ada", 1)
    assert "Files in this upload: 1" in one_body
    assert "GMT+8" in one_body

    _, _, escaped = build_email(filenames=["<img src=x>"], created_by="ada")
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


def test_notified_lookup_reads_rows_and_the_mark_does_not_change_the_schema() -> None:
    sql = " ".join(ALREADY_NOTIFIED_FILENAMES_SQL.lower().split())
    assert "from tbl_deliv_job_trans" in sql
    assert "payload::jsonb->>'status' = 'failed'" in sql
    assert "payload::jsonb->>'type' = 'deliverable'" in sql
    assert "payload::jsonb->>'notified' = 'true'" in sql
    assert "created_by" in sql
    for statement in ("create table", "alter table", "insert into", "update ", "delete "):
        assert statement not in sql
    mark = " ".join(MARK_NOTIFIED_SQL.lower().split())
    assert mark.startswith("update tbl_deliv_job_trans")
    assert '"notified": true' in mark
    for statement in ("create table", "alter table", "insert into", "delete "):
        assert statement not in mark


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


def _send_upload(monkeypatch, notices, already):
    session = _history_session(already)
    monkeypatch.setattr("app.services.unknown_template_email.load_email_config_safe", lambda: _config())
    sent: list[tuple[str, str]] = []

    def transport(config, subject, body, html_body=""):
        del config, html_body
        sent.append((subject, body))

    notify_unknown_template_job_rows(
        notices,
        session_factory=lambda: session,
        transport=transport,
    )
    return session, sent


def test_one_upload_sends_one_email_listing_each_new_file(monkeypatch) -> None:
    first = str(uuid.uuid4())
    second = str(uuid.uuid4())
    session, sent = _send_upload(
        monkeypatch,
        [_notice("a.csv", "ada", first), _notice("b.xlsx", "ada", second)],
        [],
    )
    assert len(sent) == 1
    assert sent[0][0] == _expected_subject("ada", 2)
    assert "a.csv" in sent[0][1]
    assert "b.xlsx" in sent[0][1]
    session.commit.assert_called_once()
    mark = session.execute.call_args_list[-1]
    assert "update tbl_deliv_job_trans" in " ".join(str(mark.args[0]).lower().split())
    assert set(mark.args[1]["job_txn_ids"]) == {first, second}


def test_repeat_filename_for_the_same_user_is_not_emailed_again(monkeypatch) -> None:
    session, sent = _send_upload(monkeypatch, [_notice("a.csv", "ada")], ["a.csv"])
    assert sent == []
    session.commit.assert_not_called()


def test_mixed_upload_omits_filenames_already_emailed_for_that_user(monkeypatch) -> None:
    fresh_id = str(uuid.uuid4())
    session, sent = _send_upload(
        monkeypatch,
        [_notice("A.csv", "ada"), _notice("c.csv", "Ada", fresh_id)],
        ["a.csv"],
    )
    assert len(sent) == 1
    assert "c.csv" in sent[0][1]
    assert "a.csv" not in sent[0][1].lower()
    assert session.execute.call_args_list[-1].args[1]["job_txn_ids"] == [fresh_id]


def test_same_filename_from_another_user_is_a_separate_email(monkeypatch) -> None:
    _session, sent = _send_upload(
        monkeypatch,
        [_notice("a.csv", "ada"), _notice("a.csv", "grace")],
        [],
    )
    assert [subject for subject, _body in sent] == [
        _expected_subject("ada", 1),
        _expected_subject("grace", 1),
    ]
    assert "Uploaded by: ada" in sent[0][1]
    assert "Uploaded by: grace" in sent[1][1]


def test_duplicate_filename_inside_one_upload_is_listed_once() -> None:
    first = str(uuid.uuid4())
    second = str(uuid.uuid4())
    groups = group_upload_notices(
        [_notice("a.csv", "ada", first), _notice("A.csv", "ada", second), _notice("b.xlsx", "ada")]
    )
    assert len(groups) == 1
    assert [item["filename"] for item in groups[0]["files"]] == ["a.csv", "b.xlsx"]
    assert groups[0]["files"][0]["job_txn_ids"] == [first, second]


def test_outlook_provider_uses_only_the_outlook_account(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(_flags(enabled=True, provider="outlook"), encoding="utf-8")
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))

    class _Settings:
        gmail_smtp_user = "sender@gmail.com"
        gmail_smtp_app_password = "gmail-password"
        gmail_notify_to = "alerts@gmail.com"
        outlook_smtp_user = "sender@company.com"
        outlook_smtp_password = "outlook-password"
        outlook_notify_to = ""

    monkeypatch.setattr("app.config.get_settings", lambda: _Settings())
    config = load_email_config()
    assert config.provider == "outlook"
    assert config.smtp_user == "sender@company.com"
    assert config.smtp_password == "outlook-password"
    assert config.recipient == "sender@company.com"
    assert config.should_notify is True

    sent = {}

    class _Smtp:
        def __init__(self, host, port, timeout=None) -> None:
            sent["host"] = host
            sent["port"] = port
            del timeout

        def __enter__(self):
            return self

        def __exit__(self, *args) -> None:
            del args

        def ehlo(self) -> None:
            return None

        def starttls(self) -> None:
            return None

        def login(self, user: str, password: str) -> None:
            sent["user"] = user
            del password

        def send_message(self, message) -> None:
            del message

    monkeypatch.setattr("app.services.unknown_template_email.smtplib.SMTP", _Smtp)
    default_transport(config, "Unknown file: a.csv", "File name: a.csv")
    assert sent["host"] == "smtp.office365.com"
    assert sent["port"] == 587
    assert sent["user"] == "sender@company.com"


def test_an_unrecognized_provider_does_not_send(monkeypatch, tmp_path) -> None:
    flags = tmp_path / "featureFlags.js"
    flags.write_text(
        "export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = true;\n"
        'export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER = "both";\n',
        encoding="utf-8",
    )
    monkeypatch.setenv("UNKNOWN_TEMPLATE_CHAT_FLAGS_PATH", str(flags))
    assert load_email_config_safe().should_notify is False


def test_mail_outage_does_not_fail_the_log(monkeypatch) -> None:
    monkeypatch.setattr("app.services.unknown_template_email.load_email_config_safe", lambda: _config())
    monkeypatch.setattr("app.db.get_session_factory", lambda: (_ for _ in ()).throw(RuntimeError("database down")))
    notify_unknown_template_job_rows(
        [{"job_txn_id": str(uuid.uuid4()), "filename": "a.csv", "created_by": "ada"}]
    )
