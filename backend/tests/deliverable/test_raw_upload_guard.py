from __future__ import annotations

from app.deliverable.raw_upload_guard import (
    RAW_BT_CSV_MESSAGE,
    RAW_MC_EXPORT_MESSAGE,
    deliverable_raw_upload_error,
)


def test_bt_csv_redirect() -> None:
    payload = b"Unit Type:,Counter\nStart Date:,2025-01-01\nTime,NT,ST\n07:00,1,2\n"
    assert deliverable_raw_upload_error("counts.csv", payload) == RAW_BT_CSV_MESSAGE


def test_metrocount_prn_redirect() -> None:
    payload = b"*BEGIN SAMPLE\n*CLASS 1\n"
    assert deliverable_raw_upload_error("site.prn", payload) == RAW_MC_EXPORT_MESSAGE


def test_deliverable_xlsx_not_flagged_as_raw() -> None:
    assert deliverable_raw_upload_error("report.xlsx", b"PK\x03\x04") is None
