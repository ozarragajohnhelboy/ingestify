"""Saving and reading the reviewed class rows of an ALG report."""

from datetime import datetime, timezone
from unittest.mock import MagicMock
import uuid

import pytest

from app.trj.alg_class_atr import attach_class_series, class_series_for_file
from app.trj.alg_class_save import (
    check_class_volume,
    class_rows_for_save,
    normalize_class_intervals,
    saved_class_intervals_from_rows,
)

SLOT = datetime(2026, 5, 5, 7, 0)


def _class_row(**changes) -> dict:
    row = {
        "interval_start": "2026-05-05T07:00:00",
        "movement": "wt",
        "original_class_counts": {"FHWA2": 8, "FHWA5": 1},
        "manual_class_counts": {"FHWA2": 9, "FHWA5": None},
        "class_counts": {"FHWA2": 9, "FHWA5": 1},
        "review_decision": "accepted",
    }
    row.update(changes)
    return row


def test_normalize_keeps_manual_for_accepted_and_trj_for_rejected() -> None:
    accepted = normalize_class_intervals([_class_row()])[0]
    assert accepted["movement"] == "WT"
    assert accepted["class_counts"] == {"FHWA2": 9, "FHWA5": 1}

    rejected = _class_row(review_decision="rejected", class_counts={"FHWA2": 8, "FHWA5": 1})
    assert normalize_class_intervals([rejected])[0]["class_counts"] == {"FHWA2": 8, "FHWA5": 1}


@pytest.mark.parametrize(
    "changes",
    [
        {"review_decision": None, "class_counts": {"FHWA2": 8, "FHWA5": 1}},
        {"class_counts": {"FHWA2": 8, "FHWA5": 1}},
        {"review_decision": "maybe"},
        {"original_class_counts": {"FHWA14": 1}, "class_counts": {"FHWA14": 1}, "manual_class_counts": {}},
        {"class_counts": {"FHWA2": 9}},
        {"movement": " "},
    ],
)
def test_normalize_rejects_rows_that_do_not_match_their_decision(changes: dict) -> None:
    with pytest.raises(ValueError):
        normalize_class_intervals([_class_row(**changes)])


def test_normalize_rejects_a_repeated_row() -> None:
    with pytest.raises(ValueError, match="Duplicate"):
        normalize_class_intervals([_class_row(), _class_row()])


def _volume(count: int, original: int) -> list[dict]:
    return [{
        "interval_start": SLOT,
        "movement_counts": {"WT": count},
        "original_algorithm_counts": {"WT": original},
    }]


def test_accepted_class_row_sets_the_movement_volume_to_its_class_total() -> None:
    classes = normalize_class_intervals([_class_row()])
    check_class_volume(_volume(10, 9), classes)
    with pytest.raises(ValueError, match="volume does not match"):
        check_class_volume(_volume(9, 9), classes)


def test_rejected_class_row_keeps_the_trj_volume() -> None:
    rejected = normalize_class_intervals([
        _class_row(review_decision="rejected", class_counts={"FHWA2": 8, "FHWA5": 1}),
    ])
    check_class_volume(_volume(9, 9), rejected)
    with pytest.raises(ValueError):
        check_class_volume(_volume(10, 9), rejected)


def test_class_volume_matches_when_the_volume_stamp_has_a_timezone() -> None:
    classes = normalize_class_intervals([_class_row()])
    volume = [{
        "interval_start": datetime(2026, 5, 5, 7, 0, tzinfo=timezone.utc),
        "movement_counts": {"WT": 10},
        "original_algorithm_counts": {"WT": 9},
    }]
    check_class_volume(volume, classes)
    volume[0]["movement_counts"]["WT"] = 9
    with pytest.raises(ValueError, match="volume does not match"):
        check_class_volume(volume, classes)


def test_class_rows_become_deliverable_rows_with_a_vehicle_type_per_class() -> None:
    conn = MagicMock()
    type_ids = {"FHWA2": uuid.uuid4(), "FHWA5": uuid.uuid4()}
    conn.execute.return_value.fetchall.return_value = list(type_ids.items())
    parents, objects = class_rows_for_save(
        conn,
        normalize_class_intervals([_class_row()]),
        trans_id=str(uuid.uuid4()),
        loc_id=str(uuid.uuid4()),
        created_by="tester",
        entry_exit_for=lambda movement: ("E", "W"),
    )
    assert len(parents) == 1
    assert parents[0]["payload"].startswith('{"source":"alg_class_report",')
    assert {(row["movement"], row["vehicle_type_id"], row["count_value"]) for row in objects} == {
        ("WT", type_ids["FHWA2"], 9),
        ("WT", type_ids["FHWA5"], 1),
    }


def test_class_rows_need_every_vehicle_type_to_exist() -> None:
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = [("FHWA2", uuid.uuid4())]
    with pytest.raises(ValueError, match="FHWA5"):
        class_rows_for_save(
            conn,
            normalize_class_intervals([_class_row()]),
            trans_id=str(uuid.uuid4()),
            loc_id=str(uuid.uuid4()),
            created_by=None,
            entry_exit_for=lambda movement: (None, None),
        )


def test_saved_rows_group_back_into_class_intervals() -> None:
    payload = (
        '{"source":"alg_class_report","version":1,"movement":"WT",'
        '"original_class_counts":{"FHWA2":8},"manual_class_counts":{"FHWA2":9},"review_decision":"accepted"}'
    )
    rows = [
        (SLOT, payload, "WT", "FHWA2", 9),
        (SLOT, payload, "WT", "FHWA5", 1),
        (SLOT, payload, "WT", "BIKE", 4),
    ]
    assert saved_class_intervals_from_rows(rows) == [{
        "interval_start": "2026-05-05T07:00:00",
        "movement": "WT",
        "movement_changed": False,
        "original_trj_movement": "WT",
        "class_counts": {"FHWA2": 9, "FHWA5": 1},
        "original_class_counts": {"FHWA2": 8},
        "manual_class_counts": {"FHWA2": 9},
        "review_decision": "accepted",
    }]


def _label(value: datetime) -> str:
    return f"{value.month}/{value.day}/{value.year} {value.hour}:{value.minute:02d}"


def test_class_series_follow_the_file_intervals_and_ignore_other_locations() -> None:
    rows = [
        ("a001", "run-1", SLOT, "WT", "FHWA2", 9),
        ("a001", "run-1", SLOT, "WT", "FHWA5", 1),
        ("a001", "run-1", datetime(2026, 5, 5, 9, 0), "WT", "FHWA2", 3),
        ("a002", "run-1", SLOT, "WT", "FHWA2", 50),
        ("a001", "run-0", SLOT, "WT", "FHWA2", 60),
        ("a001", "run-1", SLOT, "NT", "FHWA2", 70),
    ]
    keys, series = class_series_for_file(
        rows,
        loc_index="a001",
        trans_id="run-1",
        intervals=["5/5/2026 7:00", "5/5/2026 7:15"],
        movements=["WT"],
        label_for=_label,
    )
    assert keys == ["FHWA2", "FHWA5"]
    assert series == {"WT": {"FHWA2": {"values": [9, 0]}, "FHWA5": {"values": [1, 0]}}}


def test_attach_class_series_skips_a_report_without_class_rows() -> None:
    atr_file = {"intervals": ["5/5/2026 7:00"], "movements": ["WT"]}
    attach_class_series(atr_file, [], loc_index="a001", trans_id="run-1", label_for=_label)
    assert "class_series" not in atr_file
