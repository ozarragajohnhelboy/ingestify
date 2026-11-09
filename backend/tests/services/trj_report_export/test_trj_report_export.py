from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from io import BytesIO

import openpyxl
import pytest

from app.trj import trj_export as export


@contextmanager
def _fake_open_run(conn, run_trans_id: str = "11111111-1111-1111-1111-111111111111"):
    yield conn, {
        "trans_id": run_trans_id,
        "payload": {
            "extra_params": {
                "project_id": "25-360104",
                "location_id": "123321",
            }
        },
    }


def test_trj_volume_report_is_xlsx_with_formatted_time_cells(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(
        export,
        "_trj_analytics_rows_for_run",
        lambda conn, run_trans_id, location_id=None: {
            "file-1": [
                {
                    "interval_start": datetime(2025, 10, 4, 0, 0),
                    "movement": "ET",
                    "count_value": 3,
                },
                {
                    "interval_start": datetime(2025, 10, 4, 0, 0),
                    "movement": "WT",
                    "count_value": 4,
                },
            ]
        },
    )

    filename, content, media_type = export.build_trj_volume_report(
        project_code="25-360104",
        location_id="123321",
    )

    assert filename == "25-360104-123321 Volume.xlsx"
    assert media_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

    workbook = openpyxl.load_workbook(BytesIO(content))
    sheet = workbook["Totals"]
    assert sheet["A3"].value == datetime(2025, 10, 4, 0, 0)
    assert sheet["A3"].number_format == export._TIME_NUMBER_FORMAT
    assert sheet["B3"].value == 3
    assert sheet["C3"].value == 4
    assert sheet["D3"].value == 7


def test_trj_class_report_filename_uses_project_location_and_kind(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(
        export,
        "_trj_analytics_rows_for_run",
        lambda conn, run_trans_id, location_id=None: {
            "file-1": [
                {
                    "interval_start": datetime(2025, 10, 4, 0, 0),
                    "movement": "ET",
                    "types": ["FHWA2"],
                    "count_value": 3,
                },
            ]
        },
    )

    filename, content, media_type = export.build_trj_class_report(
        project_code="25-360104",
        location_id="123321",
    )

    assert filename == "25-360104-123321 Class.xlsx"
    assert media_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

    workbook = openpyxl.load_workbook(BytesIO(content))
    assert "ET" in workbook.sheetnames
    assert "Totals" in workbook.sheetnames


def _volume_rows_with_bike(conn, run_trans_id, location_id=None):
    return {
        "file-1": [
            {
                "interval_start": datetime(2025, 10, 4, 0, 0),
                "movement": "ET",
                "types": ["FHWA2"],
                "count_value": 3,
            },
            {
                "interval_start": datetime(2025, 10, 4, 0, 0),
                "movement": "ET",
                "types": ["BIKE"],
                "count_value": 5,
            },
        ]
    }


def test_trj_volume_report_excludes_bikes_by_default(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(export, "_trj_analytics_rows_for_run", _volume_rows_with_bike)

    _filename, content, _media = export.build_trj_volume_report(
        project_code="25-360104", location_id="123321"
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]
    # ET column only counts the FHWA2 row; the BIKE row is dropped.
    assert sheet["B3"].value == 3


def test_trj_volume_report_includes_bikes_when_requested(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(export, "_trj_analytics_rows_for_run", _volume_rows_with_bike)

    _filename, content, _media = export.build_trj_volume_report(
        project_code="25-360104", location_id="123321", include_bikes=True
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]
    # ET column now folds the 5 bikes into the 3 FHWA2 vehicles.
    assert sheet["B3"].value == 8


def test_trj_class_report_adds_bike_column_when_requested(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(export, "_trj_analytics_rows_for_run", _volume_rows_with_bike)

    _filename, content, _media = export.build_trj_class_report(
        project_code="25-360104", location_id="123321", include_bikes=True
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["ET"]
    # Header: TIME, FHWA1..FHWA13 (B..N), BIKE (O), Total (P).
    assert sheet["O2"].value == "BIKE"
    assert sheet["C3"].value == 3  # FHWA2
    assert sheet["O3"].value == 5  # BIKE
    assert sheet["P3"].value == 8  # row total


def test_trj_class_report_omits_bikes_by_default(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(export, "_trj_analytics_rows_for_run", _volume_rows_with_bike)

    _filename, content, _media = export.build_trj_class_report(
        project_code="25-360104", location_id="123321"
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["ET"]
    # No BIKE column, and the row total excludes the dropped bikes.
    assert "BIKE" not in [sheet.cell(row=2, column=c).value for c in range(1, sheet.max_column + 1)]
    assert sheet["O3"].value == 3  # Total column (TIME + FHWA1..13) = FHWA2 only


def test_modified_volume_report_keeps_raw_movements_and_applies_saved_alg_changes(monkeypatch) -> None:
    interval = datetime(2025, 10, 4, 0, 0)
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(
        export,
        "_trj_analytics_rows_for_run",
        lambda conn, run_trans_id, location_id=None: {
            "file-1": [
                {"interval_start": interval, "loc_index": "001", "movement": "ET", "types": ["FHWA2"], "count_value": 10},
                {"interval_start": interval, "loc_index": "001", "movement": "NT", "types": ["FHWA2"], "count_value": 5},
                {"interval_start": interval, "loc_index": "001", "movement": "WR", "types": ["FHWA2"], "count_value": 2},
                {"interval_start": interval, "loc_index": "002", "movement": "ET", "types": ["FHWA2"], "count_value": 8},
                {"interval_start": interval, "loc_index": "003", "movement": "SL", "types": ["FHWA2"], "count_value": 99},
                {"interval_start": interval, "loc_index": "001", "movement": "ET", "types": ["BIKE"], "count_value": 7},
            ]
        },
    )
    requested_reports = []

    def saved_report(*, project_code, location_id, run_trans_id):
        requested_reports.append(location_id)
        if location_id == "001":
            return {
                "found": True,
                "intervals": [{
                    "interval_start": interval,
                    "movement_counts": {"ST": 4},
                    "original_trj_movements": {"ST": "ET"},
                    "original_algorithm_counts": {"ST": 3},
                }],
            }
        return {
            "found": True,
            "intervals": [{
                "interval_start": interval,
                "movement_counts": {"ET": 9},
                "original_trj_movements": {"ET": "ET"},
                "original_algorithm_counts": {"ET": 8},
            }],
        }

    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", saved_report)

    filename, content, media_type = export.build_trj_modified_volume_report(
        project_code="25-360104",
        location_ids=["001", "002", "001"],
    )

    assert filename.endswith(" Volume.xlsx")
    assert media_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert requested_reports == ["001", "002"]
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]
    headers = [sheet.cell(row=2, column=column).value for column in range(1, sheet.max_column + 1)]
    row = {headers[column - 1]: sheet.cell(row=3, column=column).value for column in range(1, sheet.max_column + 1)}

    # The ALG edit moves three vehicles from ET to ST at location 001 and sets
    # ST to four. Location 002's adjusted ET count is nine. Untouched NT/WR
    # movements remain, the unselected location is excluded, and bikes default
    # to excluded.
    assert row["ET"] == 16
    assert row["NT"] == 5
    assert row["ST"] == 4
    assert row["WR"] == 2
    assert "SL" not in headers
    assert row["Total"] == 27
    totals_row = sheet.max_row
    assert sheet.cell(row=totals_row, column=headers.index("Total") + 1).value == 27


def test_modified_volume_report_can_include_bike_counts(monkeypatch) -> None:
    interval = datetime(2025, 10, 4, 0, 0)
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(
        export,
        "_trj_analytics_rows_for_run",
        lambda conn, run_trans_id, location_id=None: {
            "file-1": [
                {"interval_start": interval, "loc_index": "001", "movement": "ET", "types": ["FHWA2"], "count_value": 3},
                {"interval_start": interval, "loc_index": "001", "movement": "ET", "types": ["BIKE"], "count_value": 5},
            ]
        },
    )
    monkeypatch.setattr(
        export,
        "fetch_saved_alg_report_intervals",
        lambda **kwargs: {
            "found": True,
            "intervals": [{
                "interval_start": interval,
                "movement_counts": {"ET": 4},
                "original_trj_movements": {"ET": "ET"},
                "original_algorithm_counts": {"ET": 3},
            }],
        },
    )

    _filename, content, _media = export.build_trj_modified_volume_report(
        project_code="25-360104", location_id="001", include_bikes=True
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Totals"]

    # Include bikes in the source movement count, then apply the saved ALG
    # replacement to that movement.
    assert sheet["B3"].value == 4


def test_modified_volume_report_requires_a_saved_alg_report(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(object()))
    monkeypatch.setattr(export, "_trj_analytics_rows_for_run", lambda *args: {"file-1": []})
    monkeypatch.setattr(export, "fetch_saved_alg_report_intervals", lambda **kwargs: {"found": False})

    with pytest.raises(LookupError, match="No finished ALG report"):
        export.build_trj_modified_volume_report(project_code="25-360104", location_id="001")


class _SpeedConn:
    def execution_options(self, **kwargs):
        return self

    def execute(self, statement, params):
        assert params["location_id"] == "123321"
        assert "JOIN dim_loc l ON l.loc_id = t.loc_id" in str(statement)
        return [
            (
                datetime(2025, 10, 4, 0, 0, tzinfo=timezone.utc),
                ["FHWA2"],
                "North",
                "South",
                1,
                157,
                209,
                35.5,
            ),
            (
                datetime(2025, 10, 4, 0, 0, tzinfo=timezone.utc),
                ["BIKE"],
                "East",
                "West",
                2,
                160,
                210,
                12.0,
            ),
        ]


def test_trj_speed_report_is_xlsx_with_seconds_visible(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(_SpeedConn()))

    filename, content, media_type = export.build_trj_speed_report(
        project_code="25-360104",
        location_id="123321",
    )

    assert filename == "25-360104-123321 Speed.xlsx"
    assert media_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

    workbook = openpyxl.load_workbook(BytesIO(content))
    sheet = workbook["Speed"]
    assert sheet["E2"].value == datetime(2025, 10, 4, 0, 0, 6)
    assert sheet["F2"].value == datetime(2025, 10, 4, 0, 0, 8)
    assert sheet["E2"].number_format == "m/d/yyyy h:mm:ss"
    assert sheet["F2"].number_format == "m/d/yyyy h:mm:ss"


def test_trj_speed_report_excludes_bikes_by_default(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(_SpeedConn()))

    _filename, content, _media = export.build_trj_speed_report(
        project_code="25-360104", location_id="123321"
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Speed"]
    # Only the FHWA2 trajectory survives; the BIKE row is dropped.
    assert sheet["A2"].value == "FHWA2"
    assert sheet["A3"].value is None


def test_trj_speed_report_includes_bikes_when_requested(monkeypatch) -> None:
    monkeypatch.setattr(export, "_open_run", lambda *args: _fake_open_run(_SpeedConn()))

    _filename, content, _media = export.build_trj_speed_report(
        project_code="25-360104", location_id="123321", include_bikes=True
    )
    sheet = openpyxl.load_workbook(BytesIO(content))["Speed"]
    assert sheet["A2"].value == "FHWA2"
    assert sheet["A3"].value == "BIKE"
