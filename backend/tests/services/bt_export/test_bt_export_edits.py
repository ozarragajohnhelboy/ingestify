"""All Flow hand-edited counts laid over raw manual-count CSV bytes."""
from __future__ import annotations

import io
import zipfile

import pytest

from app.bt.bt_export import build_csv_export_zip
from app.bt.bt_export_edits import apply_count_edits_to_csv

_CSV = (
    b"Unit Type:,Cars\r\n"
    b"Start Date:,05/13/2026\r\n"
    b"TIME,NL,NT,NR\r\n"
    b"5/13/2026 7:00,1,3,1\r\n"
    b"5/13/2026 7:15,2,4,2\r\n"
    b"5/14/2026 7:00,5,6,7\r\n"
)


def _rows(data: bytes) -> list[bytes]:
    return data.split(b"\r\n")


def test_edited_cell_changes_and_every_other_line_stays_byte_for_byte():
    out = apply_count_edits_to_csv(_CSV, [{"interval": "5/13/2026 7:00", "movement": "NT", "value": 8}])
    assert _rows(out) == [
        b"Unit Type:,Cars",
        b"Start Date:,05/13/2026",
        b"TIME,NL,NT,NR",
        b"5/13/2026 7:00,1,8,1",
        b"5/13/2026 7:15,2,4,2",
        b"5/14/2026 7:00,5,6,7",
        b"",
    ]


@pytest.mark.parametrize(
    ("interval", "movement", "value", "expected_line"),
    [
        ("5/13/2026 7:15", "NL", 20, b"5/13/2026 7:15,20,4,2"),
        ("5/14/2026 7:00", "NR", 0, b"5/14/2026 7:00,5,6,0"),
        ("05/13/2026 07:00", "nl", 9, b"5/13/2026 7:00,9,3,1"),
    ],
)
def test_edit_lands_on_its_own_date_interval_and_movement(interval, movement, value, expected_line):
    out = apply_count_edits_to_csv(_CSV, [{"interval": interval, "movement": movement, "value": value}])
    assert expected_line in _rows(out)
    changed = [line for line in _rows(out) if line not in _rows(_CSV)]
    assert changed == [expected_line]


def test_keeps_bom_lf_endings_and_quoted_cells():
    raw = b'\xef\xbb\xbfTitle,"A, B"\nTIME,NT\n5/13/2026 7:00,3\n5/13/2026 7:15,4\n'
    out = apply_count_edits_to_csv(raw, [{"interval": "5/13/2026 7:15", "movement": "NT", "value": 11}])
    assert out == b'\xef\xbb\xbfTitle,"A, B"\nTIME,NT\n5/13/2026 7:00,3\n5/13/2026 7:15,11\n'


@pytest.mark.parametrize(
    "edits",
    [
        [],
        [{"interval": "5/13/2026 9:00", "movement": "NT", "value": 8}],
        [{"interval": "5/13/2026 7:00", "movement": "ZZ", "value": 8}],
        [{"interval": "not a time", "movement": "NT", "value": 8}],
        [{"interval": "5/13/2026 7:00", "movement": "NT", "value": -1}],
    ],
)
def test_edits_that_match_nothing_return_the_same_bytes(edits):
    assert apply_count_edits_to_csv(_CSV, edits) == _CSV


def test_a_repeated_column_header_is_left_alone():
    raw = b"TIME,NT,NT\n5/13/2026 7:00,1,2\n"
    out = apply_count_edits_to_csv(raw, [{"interval": "5/13/2026 7:00", "movement": "NT", "value": 9}])
    assert out == raw


def test_two_locations_each_take_only_their_own_edits(monkeypatch):
    names = [
        "Data Archive BT/Flowed/CSV/26-450017 Cars-001.csv",
        "Data Archive BT/Flowed/CSV/26-450017 Cars-014.csv",
    ]
    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", lambda *a, **k: _CSV)
    zip_bytes, included, skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="prefix",
        object_names=names,
        project_code="26-450017",
        edits_by_object={
            names[0]: [{"interval": "5/13/2026 7:00", "movement": "NT", "value": 8}],
            names[1]: [{"interval": "5/13/2026 7:15", "movement": "NL", "value": 30}],
        },
    )
    assert skipped == []
    assert set(included) == set(names)
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        first = zf.read("26-450017/001/Cars/26-450017 Cars-001.csv")
        second = zf.read("26-450017/014/Cars/26-450017 Cars-014.csv")
    assert b"5/13/2026 7:00,1,8,1" in first and b"5/13/2026 7:15,2,4,2" in first
    assert b"5/13/2026 7:15,30,4,2" in second and b"5/13/2026 7:00,1,3,1" in second


def test_zip_without_edits_is_the_raw_file(monkeypatch):
    name = "Data Archive BT/Flowed/CSV/26-450017 Cars-001.csv"
    monkeypatch.setattr("app.bt.bt_export.download_blob_bytes", lambda *a, **k: _CSV)
    zip_bytes, _included, _skipped = build_csv_export_zip(
        bucket_name="bucket",
        destination_prefix="prefix",
        object_names=[name],
        project_code="26-450017",
    )
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.read("26-450017/001/Cars/26-450017 Cars-001.csv") == _CSV
