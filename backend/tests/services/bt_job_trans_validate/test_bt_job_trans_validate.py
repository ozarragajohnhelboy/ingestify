from datetime import datetime

from unittest.mock import MagicMock, patch

from app.bt.bt_parse import (
    build_merged_manual_count_row,
    classify_count_cell,
    find_blank_column_header_issues,
    find_duplicate_column_header_issues,
    find_duplicate_time_rows,
    find_out_of_order_time_rows,
    find_unparseable_time_rows,
    merge_duplicate_header_cell_values,
    parse_csv_for_plot,
)
from app.bt.bt_persist import plot_csv_file_mappings
from app.bt.bt_validate import (
    _blank_column_headers_from_bytes,
    _cell_issues_from_csv_bytes,
    _cell_issues_from_plot_rows,
    _duplicate_column_headers_from_bytes,
    _duplicate_time_rows_from_bytes,
    _find_missing_intervals,
    _invalid_time_rows_from_bytes,
    _merge_cell_issue_lists,
    _merge_source_issues,
    _out_of_order_time_rows_from_bytes,
    _out_of_order_time_rows_from_plot_rows,
    _parse_tbl_payload,
    _raw_cell_from_payload,
    validate_job_trans_file,
    _bt_db_check_issue_counts,
)


def test_find_missing_intervals_returns_gap() -> None:
    times = [
        datetime(2024, 1, 1, 8, 0),
        datetime(2024, 1, 1, 8, 30),
    ]
    missing = _find_missing_intervals(times, interval_minutes=15)
    assert missing == ["01/01/2024 08:15"]


def test_find_duplicate_time_rows_allows_five_minute_intervals() -> None:
    csv_bytes = (
        b"TIME,NL,NT\r\n"
        b"4/14/2026 7:15,0,0\r\n"
        b"4/14/2026 7:20,0,0\r\n"
        b"4/14/2026 7:25,0,0\r\n"
        b"4/14/2026 7:30,1,0\r\n"
    ).replace(b"\r\n", b"\n")
    assert find_duplicate_time_rows(csv_bytes) == []


def test_infer_interval_minutes_from_csv_bytes() -> None:
    from app.bt.bt_parse import infer_interval_minutes_from_csv_bytes

    five_min_csv = (
        b"TIME,NL\r\n"
        b"4/14/2026 7:15,0\r\n"
        b"4/14/2026 7:20,0\r\n"
        b"4/14/2026 7:25,0\r\n"
    ).replace(b"\r\n", b"\n")
    assert infer_interval_minutes_from_csv_bytes(five_min_csv) == 5

    fifteen_min_csv = (
        b"TIME,NL\r\n"
        b"12/04/2023 07:00,1\r\n"
        b"12/04/2023 07:15,2\r\n"
    ).replace(b"\r\n", b"\n")
    assert infer_interval_minutes_from_csv_bytes(fifteen_min_csv) == 15


def test_classify_count_cell_integer() -> None:
    assert classify_count_cell("42") == "integer"
    assert classify_count_cell(42) == "integer"
    assert classify_count_cell("0") == "integer"


def test_classify_count_cell_negative() -> None:
    assert classify_count_cell("-1") == "negative"
    assert classify_count_cell("-10") == "negative"
    assert classify_count_cell("-100") == "negative"
    assert classify_count_cell(-5) == "negative"
    assert classify_count_cell("-2.1") == "decimal"


def test_classify_count_cell_decimal() -> None:
    assert classify_count_cell("2.1") == "decimal"
    assert classify_count_cell(2.1) == "decimal"
    assert classify_count_cell("2.0") == "decimal"


def test_classify_count_cell_invalid() -> None:
    assert classify_count_cell("abc") == "invalid"
    assert classify_count_cell("2.1.0") == "invalid"


def test_classify_count_cell_empty() -> None:
    assert classify_count_cell("") == "empty"
    assert classify_count_cell(None) == "empty"


def test_raw_cell_from_payload_prefers_source_cell() -> None:
    payload = {"source_cell": "2.5", "source_row": {"NL": "0"}}
    assert _raw_cell_from_payload(payload, "NL") == "2.5"


def test_cell_issues_from_plot_rows_detects_bad_cells() -> None:
    interval = datetime(2024, 1, 1, 8, 0)
    rows = [
        {
            "interval_start": interval,
            "movement": "NL",
            "payload": {
                "time": "01/01/2024 08:00",
                "source_cell": "abc",
                "source_line": 5,
                "source_row": {"TIME": "01/01/2024 08:00", "NL": "abc", "NT": "1"},
            },
        },
        {
            "interval_start": interval,
            "movement": "NT",
            "payload": {
                "time": "01/01/2024 08:00",
                "source_cell": "-2",
                "source_line": 5,
                "source_row": {"TIME": "01/01/2024 08:00", "NL": "abc", "NT": "-2"},
            },
        },
        {
            "interval_start": datetime(2024, 1, 1, 8, 30),
            "movement": "NL",
            "payload": {
                "time": "01/01/2024 08:30",
                "source_cell": "",
                "source_line": 6,
                "source_row": {"TIME": "01/01/2024 08:30", "NL": ""},
            },
        },
    ]
    empty_cells, decimal_cells, negative_cells, invalid_cells, missing_intervals = _cell_issues_from_plot_rows(rows)
    assert len(invalid_cells) == 1
    assert invalid_cells[0]["column"] == "NL"
    assert invalid_cells[0]["line"] == 5
    assert len(negative_cells) == 1
    assert negative_cells[0]["column"] == "NT"
    assert negative_cells[0]["line"] == 5
    assert len(empty_cells) == 1
    assert empty_cells[0]["line"] == 6
    assert missing_intervals == [{"interval": "01/01/2024 08:15"}]


def test_cell_issues_from_csv_bytes_detects_bad_cells() -> None:
    csv_bytes = (
        b"Unit Type:,Cars\r\n"
        b"Start Date:,01/01/2024\r\n"
        b"Start Time:,08:00\r\n"
        b"TIME,NL,NT\r\n"
        b"01/01/2024 08:00,abc,-2\r\n"
        b"01/01/2024 08:30,,\r\n"
    ).replace(b"\r\n", b"\n")
    empty_cells, decimal_cells, negative_cells, invalid_cells = _cell_issues_from_csv_bytes(
        csv_bytes,
        object_name="26-450017 Cars-001.csv",
    )
    assert len(invalid_cells) == 1
    assert invalid_cells[0]["column"] == "NL"
    assert invalid_cells[0]["line"] == 5
    assert len(negative_cells) == 1
    assert negative_cells[0]["column"] == "NT"
    assert negative_cells[0]["line"] == 5
    assert len(empty_cells) == 2
    assert {cell["line"] for cell in empty_cells} == {6}
    assert decimal_cells == []


def test_find_unparseable_time_rows_detects_bad_formats() -> None:
    csv_bytes = (
        b"TIME,NL,NT\r\n"
        b"01/01/2024 08:00,1,2\r\n"
        b"32/01/2025 08:00,3,4\r\n"
        b"not-a-date,5,6\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_unparseable_time_rows(csv_bytes)
    assert len(issues) == 2
    assert issues[0]["time"] == "32/01/2025 08:00"
    assert "row not plotted" in issues[0]["detail"]
    assert issues[1]["time"] == "not-a-date"
    assert "row not plotted" in issues[1]["detail"]


def test_find_unparseable_time_rows_detects_blank_time_with_counts() -> None:
    """Required TIME missing: blank TIME cell but movement counts present (skipped on plot)."""
    csv_bytes = (
        b"TIME,NL,NT,NR\r\n"
        b"01/01/2024 07:00,1,2,3\r\n"
        b",6,30,12\r\n"
        b"01/01/2024 07:30,4,5,6\r\n"
        b",,,\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_unparseable_time_rows(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["line"] == 3
    assert issues[0]["time"] == ""
    assert "Missing required TIME" in str(issues[0].get("detail") or "")
    assert "row 3" in str(issues[0].get("detail") or "").lower()
    assert "col a" in str(issues[0].get("detail") or "").lower()


def test_invalid_time_rows_from_bytes_includes_line_numbers() -> None:
    csv_bytes = (
        b"TIME,NL,NT\r\n"
        b"01/01/2024 08:00,1,2\r\n"
        b"bad-time,3,4\r\n"
    ).replace(b"\r\n", b"\n")
    issues = _invalid_time_rows_from_bytes(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["time"] == "bad-time"
    assert issues[0]["line"] == 3
    assert issues[0]["column"] == "TIME"
    assert "row not plotted" in issues[0]["detail"]


def test_invalid_time_rows_from_bytes_includes_blank_required_time() -> None:
    csv_bytes = (
        b"TIME,NL,NT\r\n"
        b"01/01/2024 08:00,1,2\r\n"
        b",3,4\r\n"
    ).replace(b"\r\n", b"\n")
    issues = _invalid_time_rows_from_bytes(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["time"] == "(blank)"
    assert issues[0]["line"] == 3
    assert issues[0]["column"] == "TIME"
    assert "Missing required TIME" in issues[0]["detail"]



def test_merge_cell_issue_lists_dedupes() -> None:
    left = [{"time": "01/01/2024 08:00", "column": "NL", "value": "abc"}]
    right = [{"time": "01/01/2024 08:00", "column": "NL", "value": "abc"}]
    merged = _merge_cell_issue_lists(left, right)
    assert len(merged) == 1


def test_parse_tbl_payload_accepts_text_json_and_dict() -> None:
    assert _parse_tbl_payload('{"source_cell": "1", "time": "08:00"}') == {
        "source_cell": "1",
        "time": "08:00",
    }
    assert _parse_tbl_payload({"source_row": {"NL": "2"}}) == {"source_row": {"NL": "2"}}
    assert _parse_tbl_payload("{'source_cell': '1', 'time': '08:00'}") == {
        "source_cell": "1",
        "time": "08:00",
    }
    assert _parse_tbl_payload("") == {}
    assert _parse_tbl_payload("not-json") == {}


def test_parse_csv_for_plot_stores_decimal_count_as_null() -> None:
    csv_bytes = (
        b"Unit Type:,Cars\r\n"
        b"Start Date:,01/01/2024\r\n"
        b"Start Time:,08:00\r\n"
        b"TIME,NL,NT,ST\r\n"
        b"01/01/2024 08:00,3.5,-2,abc\r\n"
        b"01/01/2024 08:15,1,2,0\r\n"
    ).replace(b"\r\n", b"\n")
    _header, rows = parse_csv_for_plot(
        csv_bytes,
        object_name="26-450017/Manual-counts/Cars/26-450017 Cars-001.csv",
        filename="26-450017 Cars-001.csv",
    )
    assert len(rows) == 5
    nl_decimal = next(
        r for r in rows if r["movement"] == "NL" and r["payload"]["source_cell"] == "3.5"
    )
    assert nl_decimal["count_value"] is None
    assert {(r["movement"], r["count_value"]) for r in rows} == {
        ("NL", None),
        ("NL", 1),
        ("NT", 2),
        ("ST", 0),
        ("NT", -2),
    }
    nt_negative = next(
        r for r in rows if r["movement"] == "NT" and r["payload"]["source_cell"] == "-2"
    )
    assert nt_negative["count_value"] == -2


def test_parse_csv_for_plot_stores_tester_decimal_nr_as_null() -> None:
    """Van case: 2.5 in NR at 12/4/2025 7:00 — row kept with null count."""
    csv_bytes = (
        b"Unit Type:,MICROTALLY\r\n"
        b"Location:,25-140415-001\r\n"
        b"TIME,NL,NT,NR,SL,ST,SR\r\n"
        b"12/4/2025 7:00,0,0,2.5,0,0,0\r\n"
        b"12/4/2025 7:15,0,0,0,0,0,0\r\n"
    ).replace(b"\r\n", b"\n")
    _header, rows = parse_csv_for_plot(
        csv_bytes,
        object_name="25-140415/Manual-counts/Cars/25-140415 Cars-001.csv",
        filename="25-140415 Cars-001.csv",
    )
    nr_decimal = next(
        r for r in rows
        if r["movement"] == "NR" and r["payload"]["time"] == "12/4/2025 7:00"
    )
    assert nr_decimal["count_value"] is None
    assert nr_decimal["payload"]["source_cell"] == "2.5"
    assert len([r for r in rows if r["payload"]["time"] == "12/4/2025 7:00"]) == 6


def test_parse_csv_for_plot_stores_negative_whole_numbers() -> None:
    csv_bytes = (
        b"Unit Type:,Cars\r\n"
        b"Start Date:,01/01/2024\r\n"
        b"Start Time:,08:00\r\n"
        b"TIME,NL\r\n"
        b"01/01/2024 08:00,-5\r\n"
    ).replace(b"\r\n", b"\n")
    _header, rows = parse_csv_for_plot(
        csv_bytes,
        object_name="26-450017/Manual-counts/Cars/26-450017 Cars-001.csv",
        filename="26-450017 Cars-001.csv",
    )
    assert len(rows) == 1
    assert rows[0]["count_value"] == -5


def test_parse_csv_for_plot_stores_empty_cells_as_null() -> None:
    csv_bytes = (
        b"Unit Type:,Cars\r\n"
        b"Start Date:,01/01/2024\r\n"
        b"Start Time:,08:00\r\n"
        b"TIME,NL,NT\r\n"
        b"01/01/2024 08:00,,2\r\n"
        b"01/01/2024 08:15,1,2\r\n"
    ).replace(b"\r\n", b"\n")
    _header, rows = parse_csv_for_plot(
        csv_bytes,
        object_name="26-450017/Manual-counts/Cars/26-450017 Cars-001.csv",
        filename="26-450017 Cars-001.csv",
    )
    nl_blank = next(r for r in rows if r["movement"] == "NL" and r["payload"]["source_cell"] == "")
    assert nl_blank["count_value"] is None
    assert len(rows) == 4


def test_parse_csv_for_plot_skips_unknown_columns() -> None:
    csv_bytes = (
        b"Unit Type:,Bikes\r\n"
        b"Start Date:,12/04/2025\r\n"
        b"TIME,NL,NT,NR,SL,ST,SR,A+B\r\n"
        b"12/04/2025 07:00,0,0,0,0,0,0,23\r\n"
    ).replace(b"\r\n", b"\n")
    _header, rows = parse_csv_for_plot(
        csv_bytes,
        object_name="25-140415/Manual-counts/Bikes/25-140415 Bikes 001.csv",
        filename="25-140415 Bikes 001.csv",
    )
    movements = {r["movement"] for r in rows}
    assert "A+B" not in movements
    assert "NL" in movements


def test_unknown_columns_from_csv_bytes() -> None:
    from app.bt.bt_validate import _unknown_columns_from_bytes

    csv_bytes = (
        b"TIME,NL,A+B\r\n"
        b"01/01/2024 08:00,1,23\r\n"
    ).replace(b"\r\n", b"\n")
    issues = _unknown_columns_from_bytes(csv_bytes)
    assert issues == [{"column": "A+B", "line": 1, "detail": "Unknown column (not plotted to database)"}]


def test_find_duplicate_time_rows() -> None:
    csv_bytes = (
        b"TIME,NL,NT\r\n"
        b"12/04/2023 07:00,1,0\r\n"
        b"12/04/2023 07:00,2,0\r\n"
        b"12/04/2023 07:00,3,0\r\n"
        b"12/04/2023 07:15,0,1\r\n"
        b"12/04/2023 07:15,0,2\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_duplicate_time_rows(csv_bytes)
    assert len(issues) == 2
    assert issues[0]["time"] == "12/04/2023 07:00"
    assert issues[0]["line"] == 2
    assert "3 rows" in issues[0]["detail"]
    assert issues[1]["time"] == "12/04/2023 07:15"
    assert "2 rows" in issues[1]["detail"]


def test_duplicate_time_rows_from_csv_bytes() -> None:
    csv_bytes = (
        b"TIME,NL\r\n"
        b"12/04/2023 07:00,1\r\n"
        b"12/04/2023 07:00,2\r\n"
    ).replace(b"\r\n", b"\n")
    issues = _duplicate_time_rows_from_bytes(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["time"] == "12/04/2023 07:00"
    assert issues[0]["line"] == 2
    assert issues[0]["column"] == "TIME"
    assert "Duplicate TIME" in issues[0]["detail"]


def test_plot_csv_file_mappings_skips_only_the_duplicate_rows(monkeypatch) -> None:
    """A repeated timestamp must not cost the file its other rows in Analytics."""
    csv_bytes = (
        b"TIME,NL\r\n"
        b"12/04/2023 07:00,1\r\n"
        b"12/04/2023 07:15,2\r\n"
        b"12/04/2023 07:30,3\r\n"
        b"12/04/2023 07:00,1\r\n"
    ).replace(b"\r\n", b"\n")
    monkeypatch.setattr("app.bt.bt_persist._ensure_project", lambda *_a, **_k: "proj-id")
    monkeypatch.setattr("app.bt.bt_persist._ensure_loc_id_for_csv", lambda *_a, **_k: "loc-id")
    monkeypatch.setattr(
        "app.bt.bt_persist._find_existing_trans_id_by_object", lambda *_a, **_k: None
    )
    monkeypatch.setattr("app.bt.bt_persist._insert_dim_job_trans_source", lambda *_a, **_k: None)
    monkeypatch.setattr(
        "app.bt.bt_persist._build_csv_tbl_batch",
        lambda *_a, **kwargs: list(range(len(kwargs["data_rows"]))),
    )

    outcome, batch = plot_csv_file_mappings(
        MagicMock(),
        csv_bytes,
        "26-450017 Cars-001.csv",
        "26-450017/Manual-counts/Cars/26-450017 Cars-001.csv",
        "26-450017/Manual-counts/Cars",
    )

    assert outcome["plotted"] is True
    assert outcome["rows_inserted"] == 3
    assert len(batch) == 3
    assert outcome["duplicate_rows_skipped"] == [5]
    assert "12/04/2023 07:00" in outcome["duplicate_time_detail"]


def test_parse_manual_count_location_index_strips_gcs_append_suffix() -> None:
    from app.bt.bt_parse import parse_manual_count_location_index

    assert parse_manual_count_location_index("26-450017 Bikes-001(9).csv") == "001"
    assert parse_manual_count_location_index("26-450017 Cars-002(12).csv") == "002"
    assert (
        parse_manual_count_location_index(
            "counts.csv",
            {"location_code": "26-450017-026"},
        )
        == "026"
    )


def test_merge_duplicate_header_cell_values_sums_counts() -> None:
    assert merge_duplicate_header_cell_values(["1", "2"]) == "3"
    assert merge_duplicate_header_cell_values(["1", ""]) == "1"
    assert merge_duplicate_header_cell_values(["-1", "2"]) == "1"


def test_build_merged_manual_count_row_collapses_duplicate_su() -> None:
    headers = ["TIME", "NL", "SU", "SU"]
    merged, movements = build_merged_manual_count_row(headers, ["12/4/2025 7:00", "0", "1", "2"])
    assert movements == ["NL", "SU"]
    assert merged["NL"] == "0"
    assert merged["SU"] == "3"


def test_parse_csv_for_plot_sums_duplicate_column_headers() -> None:
    csv_bytes = (
        b"TIME,NL,SU,SU\r\n"
        b"12/04/2025 07:00,0,1,2\r\n"
        b"12/04/2025 07:15,0,0,0\r\n"
    ).replace(b"\r\n", b"\n")
    _header, rows = parse_csv_for_plot(
        csv_bytes,
        object_name="25-140415/Manual-counts/Bikes/25-140415 Bikes-001.csv",
        filename="25-140415 Bikes-001.csv",
    )
    su_rows = [r for r in rows if r["movement"] == "SU"]
    assert len(su_rows) == 2
    assert su_rows[0]["count_value"] == 3
    assert su_rows[1]["count_value"] == 0


def test_find_duplicate_column_header_issues() -> None:
    csv_bytes = (
        b"TIME,NL,SU,SU\r\n"
        b"12/04/2025 07:00,0,1,2\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_duplicate_column_header_issues(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["column"] == "SU"
    assert "summed" in issues[0]["detail"].lower()


def test_duplicate_column_headers_from_bytes() -> None:
    csv_bytes = (
        b"TIME,NL,SU,SU\r\n"
        b"12/04/2025 07:00,0,1,2\r\n"
    ).replace(b"\r\n", b"\n")
    issues = _duplicate_column_headers_from_bytes(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["column"] == "SU"
    assert issues[0]["line"] == 1


def test_find_blank_column_header_issues_with_counts() -> None:
    """Blank header between WL and WR (missing WT) with count data must be flagged."""
    csv_bytes = (
        b"TIME,NL,WL,,WR\r\n"
        b"12/04/2025 07:00,1,2,242,3\r\n"
        b"12/04/2025 07:15,0,0,250,1\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_blank_column_header_issues(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["column"] == "(blank)"
    assert issues[0]["line"] == 1
    assert "col 4" in issues[0]["detail"]


def test_find_blank_column_header_issues_interior_even_without_counts() -> None:
    """Missing WL between ER and WT — blank header must flag even if cells are empty."""
    csv_bytes = (
        b"TIME,NL,ER,,WT,WR,NU\r\n"
        b"12/04/2025 07:00,1,0,,0,0,0\r\n"
        b"12/04/2025 07:15,0,0,,0,0,0\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_blank_column_header_issues(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["line"] == 1
    assert "col 4" in issues[0]["detail"]
    assert "between named columns" in issues[0]["detail"]


def test_find_blank_column_header_issues_ignores_trailing_zero_padding() -> None:
    csv_bytes = (
        b"TIME,NL,NT,,,\r\n"
        b"12/04/2025 07:00,1,2,0,0\r\n"
    ).replace(b"\r\n", b"\n")
    assert find_blank_column_header_issues(csv_bytes) == []


def test_blank_column_headers_from_bytes() -> None:
    csv_bytes = (
        b"TIME,NL,,NT\r\n"
        b"12/04/2025 07:00,1,99,2\r\n"
    ).replace(b"\r\n", b"\n")
    issues = _blank_column_headers_from_bytes(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["column"] == "(blank)"
    assert issues[0]["line"] == 1
    assert "not plotted" in issues[0]["detail"].lower() or "between named" in issues[0]["detail"].lower()


def test_validate_job_trans_api_model_declares_blank_column_headers() -> None:
    """DB Check response must declare blank_column_headers or Pydantic strips them."""
    from pathlib import Path

    src = Path(__file__).resolve().parents[3] / "app" / "routers" / "upload.py"
    text = src.read_text(encoding="utf-8")
    assert "blank_column_headers: list[JobTransIssueItem]" in text


def test_ensure_project_insert_is_concurrency_safe() -> None:
    import inspect

    from app.bt.bt_persist import _ensure_project

    src = inspect.getsource(_ensure_project)
    assert "ON CONFLICT (project_code) DO NOTHING" in src


def test_validate_job_trans_file_skips_when_no_database_plot() -> None:
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__ = MagicMock(return_value=conn)
    engine.connect.return_value.__exit__ = MagicMock(return_value=False)

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value=None
    ), patch("app.bt.bt_validate._source_file_issues", return_value=None):
        result = validate_job_trans_file(
            project_code="26-450017",
            destination_prefix="moved-from-storage/26-450017/001",
            object_name="Manual-counts/Cars/26-450017 Cars-001.csv",
        )

    assert result["skipped"] is True
    assert result["skip_reason"] == "No database plot found for this file yet."
    assert result["issues"] == {}


def test_validate_job_trans_file_uses_plot_rows_when_source_unavailable() -> None:
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__ = MagicMock(return_value=conn)
    engine.connect.return_value.__exit__ = MagicMock(return_value=False)

    plot_rows = [
        {
            "interval_start": datetime(2024, 1, 1, 8, 0),
            "movement": "NL",
            "payload": {
                "time": "01/01/2024 08:00",
                "source_cell": "abc",
                "source_line": 5,
            },
        }
    ]
    cell_issues = (
        [],
        [],
        [],
        [{"time": "01/01/2024 08:00", "column": "NL", "value": "abc", "line": 5}],
        [],
    )

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value="trans-1"
    ), patch("app.bt.bt_validate._db_plot_has_source_cells", return_value=True), patch(
        "app.bt.bt_validate._interval_minutes_for_trans", return_value=15
    ), patch(
        "app.bt.bt_validate._db_plot_rows_for_validation", return_value=(plot_rows, False)
    ) as mock_rows, patch(
        "app.bt.bt_validate._cell_issues_from_plot_rows", return_value=cell_issues
    ) as mock_cell_issues, patch(
        "app.bt.bt_validate._db_unknown_movements", return_value=[]
    ), patch("app.bt.bt_validate._db_null_counts", return_value=[]), patch(
        "app.bt.bt_validate._csv_missing_intervals_from_db_payload", return_value=[]
    ), patch("app.bt.bt_validate._source_file_issues", return_value=None):
        result = validate_job_trans_file(
            project_code="26-450017",
            destination_prefix="moved-from-storage/26-450017/001",
            object_name="Manual-counts/Cars/26-450017 Cars-001.csv",
        )

    mock_rows.assert_called_once_with(conn, "trans-1")
    mock_cell_issues.assert_called_once_with(plot_rows)
    assert result["skipped"] is False
    assert result["trans_id"] == "trans-1"
    assert result["ok"] is False
    assert len(result["issues"]["invalid_numeric_cells"]) == 1
    assert result["issues"]["invalid_time_rows"] == []
    assert result["issues"]["duplicate_time_rows"] == []
    assert result["issue_counts"].get("missing_intervals") is None


def test_bt_db_check_issue_counts_ignore_interval_gap_buckets() -> None:
    issues = {
        "missing_intervals": [{"interval": "01/01/2024 08:15"}] * 40,
        "db_missing_intervals": [{"interval": "01/01/2024 08:30"}] * 40,
        "empty_cells": [{"time": "08:00", "column": "NL"}],
        "decimal_count_cells": [],
        "negative_count_cells": [],
        "invalid_numeric_cells": [],
        "invalid_time_rows": [],
        "unknown_columns": [],
        "duplicate_time_rows": [],
        "duplicate_column_headers": [],
        "null_count_values": [],
    }
    counts = _bt_db_check_issue_counts(issues)
    assert sum(counts.values()) == 1
    assert counts["empty_cells"] == 1
    assert "null_count_values" not in counts


def test_merge_source_issues_folds_matching_null_counts_into_empty_cells() -> None:
    merged = _merge_source_issues(
        {
            "empty_cells": [{"time": "08:00", "column": "NL", "line": 10}],
            "decimal_count_cells": [{"time": "08:15", "column": "NT", "value": "1.5"}],
            "null_count_values": [
                {"interval": "08:00", "time": "08:00", "column": "NL"},
                {"interval": "08:15", "time": "08:15", "column": "NT"},
                {"interval": "08:30", "time": "08:30", "column": "ST"},
            ],
        },
        None,
    )
    assert merged["null_count_values"] == []
    empty_keys = {(item["time"], item["column"]) for item in merged["empty_cells"]}
    assert empty_keys == {("08:00", "NL"), ("08:30", "ST")}
    assert len(merged["decimal_count_cells"]) == 1


def test_merge_source_issues_folds_null_with_line_and_detail() -> None:
    merged = _merge_source_issues(
        {
            "null_count_values": [
                {"interval": "09:00", "column": "NL", "line": 12, "detail": "null in DB"},
            ],
        },
        {"empty_cells": []},
    )
    assert merged["null_count_values"] == []
    assert merged["empty_cells"][0]["time"] == "09:00"
    assert merged["empty_cells"][0]["line"] == 12
    assert merged["empty_cells"][0]["detail"] == "null in DB"


def test_merge_source_issues_keeps_source_csv_findings() -> None:
    merged = _merge_source_issues(
        {"empty_cells": [{"time": "08:00", "column": "NL"}]},
        {"empty_cells": [{"time": "08:15", "column": "NT", "line": 7}]},
    )
    keys = {(item["time"], item["column"]) for item in merged["empty_cells"]}
    assert keys == {("08:00", "NL"), ("08:15", "NT")}


def test_find_out_of_order_time_rows_detects_tsn28_pattern() -> None:
    csv_bytes = (
        b"Unit Type:,MICROTALLY\r\n"
        b"Location:,25-140415-001\r\n"
        b"TIME,NL,NT,NR\r\n"
        b"12/4/2023 7:00,0,0,0\r\n"
        b"12/4/2023 7:15,0,0,0\r\n"
        b"12/4/2023 7:30,0,0,0\r\n"
        b"12/5/2023 7:45,0,0,0\r\n"
        b"12/5/2023 8:00,0,0,0\r\n"
        b"12/4/2023 8:15,0,0,0\r\n"
    ).replace(b"\r\n", b"\n")
    issues = find_out_of_order_time_rows(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["time"] == "12/4/2023 8:15"
    assert "Out of chronological order" in issues[0]["detail"]
    assert "12/5/2023 8:00" in issues[0]["detail"]


def test_parse_accepts_day_first_time_with_seconds() -> None:
    from app.bt.bt_parse import is_nonstandard_time_format, parse_raw_datetime

    parsed = parse_raw_datetime("13/4/2025 7:30:00 AM")
    assert parsed is not None
    assert parsed.year == 2025
    assert parsed.month == 4
    assert parsed.day == 13
    assert parsed.hour == 7
    assert parsed.minute == 30
    assert is_nonstandard_time_format("13/4/2025 7:30:00 AM") is True
    assert is_nonstandard_time_format("12/4/2025 7:00") is False


def test_parse_accepts_excel_time_quirks() -> None:
    from app.bt.bt_parse import is_nonstandard_time_format, parse_raw_datetime

    glued = parse_raw_datetime("12/4/2025 5:45:00PM")
    assert glued is not None
    assert glued.hour == 17
    assert glued.minute == 45
    assert is_nonstandard_time_format("12/4/2025 5:45:00PM") is False

    spaced = parse_raw_datetime("4/13/2026  7:00")
    assert spaced is not None
    assert spaced.month == 4
    assert spaced.day == 13
    assert spaced.hour == 7

    dashed = parse_raw_datetime("03-18-2026 06:00")
    assert dashed is not None
    assert dashed.month == 3
    assert dashed.day == 18
    assert is_nonstandard_time_format("03-18-2026 06:00") is False

    iso = parse_raw_datetime("2026-04-13T07:15:00")
    assert iso is not None
    assert iso.hour == 7
    assert iso.minute == 15


def test_find_unparseable_time_rows_ignores_zero_padded_blank_time() -> None:
    csv_bytes = (
        b"TIME,NL,NT\r\n"
        b"01/01/2024 07:00,1,2\r\n"
        b",0,0\r\n"
    ).replace(b"\r\n", b"\n")
    assert find_unparseable_time_rows(csv_bytes) == []


def test_find_nonstandard_time_format_rows_flags_mixed_formats() -> None:
    from app.bt.bt_parse import find_nonstandard_time_format_rows

    csv_bytes = (
        b"TIME,NL\n"
        b"12/4/2025 7:00,0\n"
        b"12/4/2025 7:15,0\n"
        b"13/4/2025 7:30:00 AM,0\n"
        b"12/4/2025 8:00,0\n"
    )
    issues = find_nonstandard_time_format_rows(csv_bytes)
    assert len(issues) == 1
    assert issues[0]["time"] == "13/4/2025 7:30:00 AM"
    assert "Non-standard TIME format" in issues[0]["detail"]


def test_find_nonstandard_time_format_rows_ignores_us_dash_dates() -> None:
    """Microtally Day 2 exports often use MM-DD-YYYY — that is a standard TIME."""
    from app.bt.bt_parse import find_nonstandard_time_format_rows

    csv_bytes = (
        b"TIME,NL,NT\n"
        b"03-18-2026 06:00,21,2\n"
        b"03-18-2026 06:15,23,4\n"
        b"03/17/2026 06:00,29,0\n"
    )
    assert find_nonstandard_time_format_rows(csv_bytes) == []


def test_out_of_order_time_rows_from_plot_rows_uses_source_line_order() -> None:
    rows = [
        {
            "interval_start": datetime(2023, 12, 4, 7, 0),
            "movement": "NL",
            "payload": {"time": "12/4/2023 7:00", "source_line": 11, "source_cell": "0"},
        },
        {
            "interval_start": datetime(2023, 12, 5, 8, 0),
            "movement": "NL",
            "payload": {"time": "12/5/2023 8:00", "source_line": 15, "source_cell": "0"},
        },
        {
            "interval_start": datetime(2023, 12, 4, 8, 15),
            "movement": "NL",
            "payload": {"time": "12/4/2023 8:15", "source_line": 16, "source_cell": "0"},
        },
    ]
    issues = _out_of_order_time_rows_from_plot_rows(rows)
    assert len(issues) == 1
    assert issues[0]["line"] == 16
    assert issues[0]["time"] == "12/4/2023 8:15"


def test_plot_csv_file_mappings_allows_out_of_order_unique_times(monkeypatch) -> None:
    csv_bytes = (
        b"TIME,NL\r\n"
        b"12/4/2023 7:30,1\r\n"
        b"12/5/2023 8:00,2\r\n"
        b"12/4/2023 8:15,3\r\n"
    ).replace(b"\r\n", b"\n")
    monkeypatch.setattr("app.bt.bt_persist._ensure_project", lambda *_a, **_k: "proj-id")
    monkeypatch.setattr("app.bt.bt_persist._ensure_loc_id_for_csv", lambda *_a, **_k: "loc-id")
    monkeypatch.setattr("app.bt.bt_persist._find_existing_trans_id_by_object", lambda *_a, **_k: None)
    monkeypatch.setattr("app.bt.bt_persist._insert_dim_job_trans_source", lambda *_a, **_k: None)
    monkeypatch.setattr(
        "app.bt.bt_persist._build_csv_tbl_batch",
        lambda *_a, **kwargs: list(range(len(kwargs["data_rows"]))),
    )

    outcome, batch = plot_csv_file_mappings(
        MagicMock(),
        csv_bytes,
        "25-140415 Bikes-001.csv",
        "25-140415/Manual-counts/Bikes/25-140415 Bikes-001.csv",
        "25-140415/Manual-counts/Bikes",
    )
    assert outcome["plotted"] is True
    assert outcome["rows_inserted"] == 3
    assert len(batch) == 3


def test_validate_job_trans_file_surfaces_out_of_order_time_rows() -> None:
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = conn
    plot_rows = [
        {
            "interval_start": datetime(2023, 12, 5, 8, 0),
            "movement": "NL",
            "payload": {"time": "12/5/2023 8:00", "source_line": 15, "source_cell": "0"},
        },
        {
            "interval_start": datetime(2023, 12, 4, 8, 15),
            "movement": "NL",
            "payload": {"time": "12/4/2023 8:15", "source_line": 16, "source_cell": "0"},
        },
    ]

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value="trans-1"
    ), patch("app.bt.bt_validate._db_plot_has_source_cells", return_value=True), patch(
        "app.bt.bt_validate._db_plot_rows_for_validation", return_value=(plot_rows, False)
    ), patch(
        "app.bt.bt_validate._cell_issues_from_plot_rows",
        return_value=([], [], [], [], []),
    ), patch(
        "app.bt.bt_validate._db_unknown_movements", return_value=[]
    ), patch("app.bt.bt_validate._db_null_counts", return_value=[]):
        result = validate_job_trans_file(
            project_code="25-140415",
            destination_prefix="moved-from-storage/25-140415/001",
            object_name="Manual-counts/Bikes/25-140415 Bikes-001.csv",
        )

    assert result["ok"] is False
    assert len(result["issues"]["out_of_order_time_rows"]) == 1
    assert result["issue_counts"]["out_of_order_time_rows"] == 1


def test_validate_job_trans_file_does_not_flag_incomplete_when_plotted_rows_exist() -> None:
    """Older plots without source_cell metadata should still validate via count_value."""
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__ = MagicMock(return_value=conn)
    engine.connect.return_value.__exit__ = MagicMock(return_value=False)

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value="trans-1"
    ), patch("app.bt.bt_validate._source_file_issues", return_value=None), patch(
        "app.bt.bt_validate._db_plot_has_source_cells", return_value=False
    ), patch(
        "app.bt.bt_validate._db_plot_rows_for_validation", return_value=([], False)
    ), patch("app.bt.bt_validate._job_trans_row_count", return_value=12), patch(
        "app.bt.bt_validate._db_payload_cell_issues",
        return_value=([], [], [], []),
    ), patch("app.bt.bt_validate._db_unknown_movements", return_value=[]), patch(
        "app.bt.bt_validate._db_null_counts", return_value=[]
    ):
        result = validate_job_trans_file(
            project_code="26-450017",
            destination_prefix="moved-from-storage/26-450017/001",
            object_name="Manual-counts/Cars/26-450017 Cars-001.csv",
        )

    assert result["skipped"] is False
    assert result["ok"] is True
    assert result["issues"].get("validation_incomplete") in (None, [])


def test_validate_job_trans_file_flags_incomplete_only_when_plot_has_no_rows() -> None:
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__ = MagicMock(return_value=conn)
    engine.connect.return_value.__exit__ = MagicMock(return_value=False)

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value="trans-1"
    ), patch("app.bt.bt_validate._db_plot_has_source_cells", return_value=False), patch(
        "app.bt.bt_validate._db_plot_rows_for_validation", return_value=([], False)
    ), patch("app.bt.bt_validate._job_trans_row_count", return_value=0), patch(
        "app.bt.bt_validate._db_payload_cell_issues",
        return_value=([], [], [], []),
    ), patch("app.bt.bt_validate._db_unknown_movements", return_value=[]), patch(
        "app.bt.bt_validate._db_null_counts", return_value=[]
    ):
        result = validate_job_trans_file(
            project_code="26-450017",
            destination_prefix="moved-from-storage/26-450017/001",
            object_name="Manual-counts/Cars/26-450017 Cars-001.csv",
        )

    assert result["ok"] is False
    assert len(result["issues"]["validation_incomplete"]) == 1


def test_validate_job_trans_file_reports_source_issues_for_unplotted_file() -> None:
    """A file skipped at plot time has no DB rows, so DB Check must read the source CSV."""
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__ = MagicMock(return_value=conn)
    engine.connect.return_value.__exit__ = MagicMock(return_value=False)

    source_issues = {
        "empty_cells": [{"time": "2/3/2026 7:00", "column": "WT", "line": 11}],
        "duplicate_time_rows": [
            {
                "time": "2/3/2026 18:30",
                "column": "TIME",
                "line": 57,
                "detail": "Duplicate TIME (2 rows; lines 57, 59)",
            },
            {
                "time": "2/3/2026 18:45",
                "column": "TIME",
                "line": 58,
                "detail": "Duplicate TIME (2 rows; lines 58, 60)",
            },
        ],
    }

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value=None
    ), patch("app.bt.bt_validate._source_file_issues", return_value=source_issues):
        result = validate_job_trans_file(
            project_code="26-120066",
            destination_prefix="moved-from-storage/26-120066/001",
            object_name="Manual-counts/Cars/26-120066 Cars-001.csv",
        )

    assert result["skipped"] is False
    assert result["ok"] is False
    assert len(result["issues"]["duplicate_time_rows"]) == 2
    assert len(result["issues"]["empty_cells"]) == 1
    assert len(result["issues"]["not_plotted_to_db"]) == 1
    assert "duplicate TIME rows" in result["issues"]["not_plotted_to_db"][0]["detail"]
    assert result["issue_counts"]["duplicate_time_rows"] == 2


def test_validate_job_trans_file_merges_source_issues_with_db_findings() -> None:
    """Invalid TIME / duplicate rows never reach tbl_job_trans; merge them from the CSV."""
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__ = MagicMock(return_value=conn)
    engine.connect.return_value.__exit__ = MagicMock(return_value=False)

    plot_rows = [
        {
            "interval_start": datetime(2024, 1, 1, 8, 0),
            "movement": "NL",
            "payload": {"time": "01/01/2024 08:00", "source_cell": "1", "source_line": 5},
        }
    ]
    source_issues = {
        "invalid_time_rows": [{"time": "12/4/2025 5:45:00PM", "column": "TIME", "line": 6}],
        "duplicate_column_headers": [
            {"column": "SU", "line": 3, "detail": "Duplicate column header"}
        ],
        "unknown_columns": [{"column": "XX", "line": 3, "detail": "Unknown column"}],
    }

    with patch("app.bt.bt_validate.get_engine", return_value=engine), patch(
        "app.bt.bt_validate._find_trans_id", return_value="trans-1"
    ), patch("app.bt.bt_validate._db_plot_has_source_cells", return_value=True), patch(
        "app.bt.bt_validate._db_plot_rows_for_validation", return_value=(plot_rows, False)
    ), patch(
        "app.bt.bt_validate._cell_issues_from_plot_rows",
        return_value=([], [], [], [], []),
    ), patch("app.bt.bt_validate._db_unknown_movements", return_value=[]), patch(
        "app.bt.bt_validate._db_null_counts", return_value=[]
    ), patch("app.bt.bt_validate._job_trans_row_count", return_value=16), patch(
        "app.bt.bt_validate._source_file_issues", return_value=source_issues
    ):
        result = validate_job_trans_file(
            project_code="26-450017",
            destination_prefix="moved-from-storage/26-450017/001",
            object_name="Manual-counts/Cars/26-450017 Cars-001.csv",
        )

    assert result["issues"]["invalid_time_rows"] == source_issues["invalid_time_rows"]
    assert result["issues"]["duplicate_column_headers"] == source_issues["duplicate_column_headers"]
    assert result["issues"]["unknown_columns"] == source_issues["unknown_columns"]
    assert result["ok"] is False


def test_duplicate_time_detail_lists_every_duplicated_timestamp(monkeypatch) -> None:
    """The report used to show only the first pair, which misread as one duplicate."""
    csv_bytes = (
        b"TIME,NL\n"
        b"2/3/2026 18:30,1\n"
        b"2/3/2026 18:45,2\n"
        b"2/3/2026 18:30,1\n"
        b"2/3/2026 18:45,2\n"
    )
    monkeypatch.setattr("app.bt.bt_persist._ensure_project", lambda *_a, **_k: "proj-id")
    monkeypatch.setattr("app.bt.bt_persist._ensure_loc_id_for_csv", lambda *_a, **_k: "loc-id")
    monkeypatch.setattr(
        "app.bt.bt_persist._find_existing_trans_id_by_object", lambda *_a, **_k: None
    )
    monkeypatch.setattr("app.bt.bt_persist._insert_dim_job_trans_source", lambda *_a, **_k: None)
    monkeypatch.setattr(
        "app.bt.bt_persist._build_csv_tbl_batch",
        lambda *_a, **kwargs: list(range(len(kwargs["data_rows"]))),
    )

    outcome, _batch = plot_csv_file_mappings(
        MagicMock(),
        csv_bytes,
        "26-120066 Cars-001.csv",
        "26-120066/Manual-counts/Cars/26-120066 Cars-001.csv",
        "26-120066/Manual-counts/Cars",
    )

    assert outcome["duplicate_rows_skipped"] == [4, 5]
    detail = outcome["duplicate_time_detail"]
    assert "2/3/2026 18:30" in detail
    assert "2/3/2026 18:45" in detail
    assert "repeated on line 4" in detail
    assert "repeated on line 5" in detail
