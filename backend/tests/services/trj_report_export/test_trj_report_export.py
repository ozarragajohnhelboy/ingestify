from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from io import BytesIO

import openpyxl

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
        lambda conn, run_trans_id: {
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
        lambda conn, run_trans_id: {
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


class _SpeedConn:
    def execution_options(self, **kwargs):
        return self

    def execute(self, statement, params):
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
            )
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
