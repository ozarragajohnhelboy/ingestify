from __future__ import annotations

from app.deliverable.raw_upload_guard import (
    RAW_BT_CSV_MESSAGE,
    RAW_MC_EXPORT_MESSAGE,
    deliverable_raw_upload_error,
)


def test_bt_csv_redirect() -> None:
    payload = (
        b"Unit Type:,MICROTALLY\nLocation:,26-120066-001\n"
        b"TIME,NL,NT,NR,SL,ST,SR,EL,ET,ER,WL,WT,WR,NU,SU,EU,WU\n"
        b"2/3/2026 7:00,0,0,0,8,0,26,27,79,0,0,66,3,0,0,0,0\n"
    )
    assert deliverable_raw_upload_error("26-120066 Cars-001.csv", payload) == RAW_BT_CSV_MESSAGE


def test_unknown_csv_is_not_bt() -> None:
    payload = b"id:,abc\nlocation:,site\nAM,PM\n1,2\n"
    assert deliverable_raw_upload_error("5bb38f9f.csv", payload) is None


def test_metrocount_prn_redirect() -> None:
    payload = b"*BEGIN SAMPLE\n*CLASS 1\n"
    assert deliverable_raw_upload_error("site.prn", payload) == RAW_MC_EXPORT_MESSAGE


def test_deliverable_xlsx_not_flagged_as_raw() -> None:
    assert deliverable_raw_upload_error("report.xlsx", b"PK\x03\x04") is None
