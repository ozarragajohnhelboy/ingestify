from __future__ import annotations

from app.metrocount.mc_parse import (
    build_mc_validation_report,
    mc_validation_report_allows_db_save,
    normalize_mc_txt_rows,
    parse_mc_txt_file,
    validate_mc_upload_file,
)


def _class_gap_fixture(tmp_path):
    lines = [
        "*BEGIN 66 01 00004785 0060 0 5.5 0 2",
        "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13",
        "251118 0200 1 0000 0036 0001 0001 0006 0003 0000 0000 0000 0000 0000 0000 0000",
        "251118 0200 2 0000 0278 0038 0000 0006 0008 0000 0000 0000 0000 0000 0000 0000",
        "251118 0300 1 0000 0234 0014 0007 0008 0000 0000 0000 0000 0000 0000 0000 0000",
        "251118 0300 2 0000 0101 0044 0006 0010 0004 0000 0000 0000 0000 0000 0000 0000",
        "251118 0400 1 0000 0099 0013 0005 0003 0001 0000 0000 0000 0000 0000 0000 0000",
        "251118 0400 2 0000 0214 0006 0005 0011 0004 0000 0000 0000 0000 0000 0000 0000",
        "251118 0500 1 0000 0042 0046 0007 0003 0006 0000 0000 0000 0000 0000 0000 0000",
        "251118 0500 2 0000 0060 0035 0004 0011 0003 0000 0000 0000 0000 0000 0000 0000",
        "251118 0900 1 0000 0048 0014 0000 0010 0006 0000 0000 0000 0000 0000 0000 0000",
        "251118 0900 2 0000 0157 0004 0003 0010 0003 0000 0000 0000 0000 0000 0000 0000",
        "*END 66 01 00004785 0060 0 5.5 0 2",
    ]
    path = tmp_path / "00004785.txt"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_validation_report_gap_and_missing_hours(tmp_path) -> None:
    path = _class_gap_fixture(tmp_path)
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    normalized = normalize_mc_txt_rows(parsed)
    errors, warnings, _ = validate_mc_upload_file(path, original_filename="00004785.txt")

    report = build_mc_validation_report(
        parsed,
        normalized,
        validation_warnings=[
            *[f"[error] {message}" for message in errors],
            *[f"[warning] {message}" for message in warnings],
        ],
    )

    assert report["status"] == "warning"
    messages = [item["message"] for item in report["messages"]]
    issue_groups = report.get("issue_groups") or []
    group_summaries = [str(group.get("summary") or "") for group in issue_groups]
    combined = messages + group_summaries
    assert not any("unexpected timestamp gap(s) detected" in msg.lower() for msg in combined)
    assert not any("Validation found" in msg for msg in combined)
    gap_messages = [msg for msg in combined if "gap" in msg.lower()]
    assert sum(1 for msg in gap_messages if "00:00-01:00" in msg or "05:00-08:00" in msg or "09:00-24:00" in msg) >= 1
    assert any(
        "Missing" in msg and "interval" in msg.lower()
        for msg in combined
    ) or any("gap" in msg.lower() and "00:00" in msg for msg in combined)
    missing_msg = next(
        (msg for msg in combined if "Missing" in msg and "interval" in msg.lower()),
        next((msg for msg in combined if "00:00" in msg), ""),
    )
    assert "00:00" in missing_msg
    assert "05:00" in missing_msg
    assert "08:00" in missing_msg or "09:00" in missing_msg
    assert "2 warnings" not in report["summary"].lower() or "time gap" in report["summary"].lower()
    assert mc_validation_report_allows_db_save(report) is True

    details = report.get("details") or {}
    assert details.get("time_gap_count") == 3
    assert details.get("missing_interval_count") == 19
    assert "00:00" in (details.get("missing_interval_timestamps") or [])
    gap_ranges = details.get("gap_ranges") or []
    assert any(item.get("start") == "00:00" and item.get("end") == "01:00" for item in gap_ranges)

    breakdown = {item["key"]: item["count"] for item in (report.get("issue_breakdown") or [])}
    assert breakdown.get("missing_data") == 22
    assert "time_gaps" not in breakdown
    assert "missing_intervals" not in breakdown


def test_validation_report_pass_allows_db_save() -> None:
    report = {
        "status": "pass",
        "error_count": 0,
        "warning_count": 0,
        "checks": {},
        "messages": [],
    }
    assert mc_validation_report_allows_db_save(report) is True
    assert mc_validation_report_allows_db_save({"status": "warning"}) is True
    assert mc_validation_report_allows_db_save({"status": "error"}) is True


def test_validation_report_volume_missing_hours(tmp_path) -> None:
    path = tmp_path / "000328386.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Input A: 1 - North Bound - Lane= 1",
                "Input B: 2 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00,5,2",
                "2026-05-04,01:00,7,1",
                "2026-05-04,02:00,3,0",
                "In profile: Events = 15.00 / 15.00 (100.00%)",
            ]
        ),
        encoding="utf-8",
    )
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    normalized = normalize_mc_txt_rows(parsed)

    report = build_mc_validation_report(parsed, normalized)

    messages = [item["message"] for item in report["messages"]]
    issue_groups = report.get("issue_groups") or []
    group_summaries = [str(group.get("summary") or "") for group in issue_groups]
    combined = messages + group_summaries
    assert report["status"] == "warning"
    assert any("gap" in msg.lower() for msg in combined) or any(
        "Missing" in msg and "hourly interval" in msg for msg in combined
    )
    details = report.get("details") or {}
    assert (details.get("missing_interval_count") or 0) > 0
    assert mc_validation_report_allows_db_save(report) is True


def test_validation_report_skips_duplicate_imported_gap_summary(tmp_path) -> None:
    path = _class_gap_fixture(tmp_path)
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    normalized = normalize_mc_txt_rows(parsed)

    report = build_mc_validation_report(
        parsed,
        normalized,
        validation_warnings=["[warning] Validation found unexpected timestamp gap(s) detected"],
    )

    messages = [item["message"] for item in report["messages"]]
    issue_groups = report.get("issue_groups") or []
    group_summaries = [str(group.get("summary") or "") for group in issue_groups]
    combined = messages + group_summaries
    assert not any("unexpected timestamp gap(s) detected" in msg.lower() for msg in combined)
    assert any("gap" in msg.lower() for msg in combined)


def test_validation_report_volume_fifteen_minute_interval(tmp_path) -> None:
    path = tmp_path / "392884.txt"
    lines = [
        "MetroCount Traffic Executive",
        "Event List Report",
        "Site: [392884 WB] SAMPLE",
        "Input A: 2 - East bound, A trigger first.",
        "Column Legend: Date,Time,A,B",
        "* Tuesday, November 18, 2025",
        "2025-11-18,07:00,20,0",
        "2025-11-18,07:15,0,0",
        "2025-11-18,07:30,0,0",
        "2025-11-18,07:45,20,0",
        "2025-11-18,08:00,20,0",
        "2025-11-18,25:45,0,0",
        "In profile: Events = 22.50 / 40.50 (55.56%)",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed.get("interval_minutes") == 15
    normalized = normalize_mc_txt_rows(parsed)
    errors, warnings, _ = validate_mc_upload_file(path, original_filename="392884.txt")
    report = build_mc_validation_report(
        parsed,
        normalized,
        validation_warnings=[
            *[f"[error] {message}" for message in errors],
            *[f"[warning] {message}" for message in warnings],
        ],
    )

    assert report["checks"]["source"] == "pass"
    assert report["status"] == "error"
    summaries = [group["summary"] for group in report.get("issue_groups") or []]
    assert any("25:45" in summary for summary in summaries)
    assert not any("not on the hour" in summary.lower() for summary in summaries)
    assert len(report.get("issue_groups") or []) >= 1


def test_validation_report_volume_all_zero_counts_warns(tmp_path) -> None:
    path = tmp_path / "000328386.txt"
    hours = [f"2026-05-04,{hour:02d}:00,0,0" for hour in range(24)]
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Input A: 1 - North Bound - Lane= 1",
                "Input B: 2 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                *hours,
                "In profile: Events = 0.00 / 0.00 (100.00%)",
            ]
        ),
        encoding="utf-8",
    )
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    normalized = normalize_mc_txt_rows(parsed)

    report = build_mc_validation_report(parsed, normalized)

    messages = [item["message"] for item in report["messages"]]
    assert any("All normalized counts are zero" in msg for msg in messages)


def test_validation_report_enumerates_negative_value_rows(tmp_path) -> None:
    path = tmp_path / "VOL_negative.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [70009.VOL] SAMPLE",
                "Input A: 1 - North Bound - Lane= 1",
                "Input B: 2 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,15:00,-20,0",
                "2026-05-04,16:00,5,0",
                "In profile: Events = 1.00 / 1.00 (100.00%)",
            ]
        ),
        encoding="utf-8",
    )
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    normalized = normalize_mc_txt_rows(parsed)
    errors, warnings, _ = validate_mc_upload_file(path, original_filename="VOL_negative.txt")
    report = build_mc_validation_report(
        parsed,
        normalized,
        validation_warnings=[
            *[f"[error] {message}" for message in errors],
            *[f"[warning] {message}" for message in warnings],
        ],
    )

    negative_group = next(
        (group for group in (report.get("issue_groups") or []) if group.get("key") == "negative_values"),
        None,
    )
    assert negative_group is not None
    assert negative_group["count"] == 1
    assert negative_group["details"] == ["2026-05-04 15:00:00, movement=NT, lane=1 = -20"]
    assert not any("row(s) have negative counts" in str(item) for item in negative_group["details"])


def test_validation_report_dedupes_interval_sequence_gaps(tmp_path) -> None:
    path = _class_gap_fixture(tmp_path)
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    normalized = normalize_mc_txt_rows(parsed)
    errors, warnings, _ = validate_mc_upload_file(path, original_filename="00004785.txt")
    report = build_mc_validation_report(
        parsed,
        normalized,
        validation_warnings=[
            *[f"[error] {message}" for message in errors],
            *[f"[warning] {message}" for message in warnings],
        ],
    )

    gap_group = next(
        (group for group in (report.get("issue_groups") or []) if group.get("key") == "time_gaps"),
        None,
    )
    assert gap_group is not None
    details = gap_group.get("details") or []
    assert details
    assert not any("interval sequence gap" in str(item).lower() for item in details)
    assert all(str(item).lower().startswith("gap ") for item in details)
    assert not any(
        group.get("key") == "missing_intervals"
        for group in (report.get("issue_groups") or [])
    )
