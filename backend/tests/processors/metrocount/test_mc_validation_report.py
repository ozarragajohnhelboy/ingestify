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
    assert not any("unexpected timestamp gap(s) detected" in msg.lower() for msg in messages)
    assert not any("Validation found" in msg for msg in messages)
    gap_messages = [msg for msg in messages if msg.startswith("Gap ")]
    assert sum(1 for msg in gap_messages) == 3
    assert any("00:00-01:00" in msg for msg in gap_messages)
    assert any("05:00-08:00" in msg for msg in gap_messages)
    assert any("09:00-24:00" in msg for msg in gap_messages)
    assert any(
        "Missing 19 hourly start interval(s) within observed date range:"
        in msg
        for msg in messages
    )
    missing_msg = next(msg for msg in messages if "Missing 19 hourly" in msg)
    assert "00:00" in missing_msg
    assert "05:00" in missing_msg
    assert "06:00" in missing_msg
    assert "07:00" in missing_msg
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
    assert report["status"] == "warning"
    assert any("Missing" in msg and "hourly interval" in msg for msg in messages)
    assert any(msg.startswith("Gap ") for msg in messages)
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
    assert not any("unexpected timestamp gap(s) detected" in msg.lower() for msg in messages)
    assert any(msg.startswith("Gap ") for msg in messages)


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
