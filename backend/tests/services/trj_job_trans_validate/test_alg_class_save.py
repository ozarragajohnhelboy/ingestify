"""Saving and reading the reviewed class rows of an ALG report."""

from datetime import datetime, timezone
import json
from unittest.mock import MagicMock
import uuid

import pytest

from app.trj.alg_class_atr import attach_class_series, class_series_for_file, manual_series_for_file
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


def test_normalize_applies_whole_count_class_edits_to_original_counts() -> None:
    original = {f"FHWA{i}": 0 for i in range(1, 14)}
    original.update({"FHWA2": 4, "FHWA3": 31})
    edited = dict(original, FHWA2=6, FHWA3=29)
    row = _class_row(
        original_class_counts=original,
        manual_class_counts={},
        class_counts=edited,
        review_decision="rejected",
        applied_class_edits=[{
            "basis_class": "FHWA3",
            "target_class": "FHWA2",
            "percentage": 5,
            "formula": "+",
        }],
    )
    normalized = normalize_class_intervals([row])[0]
    assert normalized["original_class_counts"]["FHWA3"] == 31
    assert normalized["algorithm_class_counts"]["FHWA3"] == 29
    assert normalized["class_counts"]["FHWA3"] == 29
    assert normalized["applied_class_edits"] == row["applied_class_edits"]

    with pytest.raises(ValueError, match="edited Algorithm Counts"):
        normalize_class_intervals([dict(row, algorithm_class_counts=original)])

    with pytest.raises(ValueError, match="do not match"):
        normalize_class_intervals([_class_row(
            original_class_counts=original,
            manual_class_counts={},
            class_counts=original,
            review_decision="rejected",
            applied_class_edits=row["applied_class_edits"],
        )])


@pytest.mark.parametrize(
    ("basis", "percentage", "moved"),
    [
        (31, 5, 2),  # 1.55 rounds up
        (29, 5, 1),  # 1.45 rounds down (rounding up would move 2)
        (10, 25, 3),  # 2.5: halves round up, not to even
        (31, 1, 0),  # 0.31 moves nothing
    ],
)
def test_class_edits_round_to_the_nearest_whole_count(basis: int, percentage: int, moved: int) -> None:
    original = {f"FHWA{i}": 0 for i in range(1, 14)}
    original["FHWA3"] = basis
    edited = dict(original, FHWA2=moved, FHWA3=basis - moved)
    row = _class_row(
        original_class_counts=original,
        manual_class_counts={},
        class_counts=edited,
        review_decision="rejected",
        applied_class_edits=[{"basis_class": "FHWA3", "target_class": "FHWA2", "percentage": percentage, "formula": "+"}],
    )
    assert normalize_class_intervals([row])[0]["algorithm_class_counts"] == edited


def _adjust_row(basis: int, percentage: float, adjusted: int, edit_changes: dict | None = None) -> dict:
    original = {f"FHWA{i}": 0 for i in range(1, 14)}
    original["FHWA3"] = basis
    edited = dict(original, FHWA3=adjusted)
    edit = {"basis_class": "FHWA3", "target_class": None, "percentage": percentage, "formula": "adjust"}
    edit.update(edit_changes or {})
    return _class_row(
        original_class_counts=original,
        manual_class_counts={},
        class_counts=edited,
        review_decision="rejected",
        applied_class_edits=[edit],
    )


@pytest.mark.parametrize(
    ("basis", "percentage", "adjusted"),
    [
        (31, 20, 37),  # +6.2 rounds to +6
        (31, -50, 15),  # -15.5: halves round away from zero, the same 16 a Move of 50% takes
        (29, -5, 28),  # -1.45 rounds to -1
        (10, -25, 7),  # -2.5 rounds to -3
        (31, -100, 0),
        (31, -250, 0),  # lowering past 100% empties the class
        (4, 500, 24),
        (4, 1000, 44),
    ],
)
def test_adjust_edits_raise_or_lower_one_class_by_a_signed_percentage(basis: int, percentage: float, adjusted: int) -> None:
    row = _adjust_row(basis, percentage, adjusted)
    normalized = normalize_class_intervals([row])[0]
    assert normalized["algorithm_class_counts"] == row["class_counts"]
    assert normalized["original_class_counts"]["FHWA3"] == basis


@pytest.mark.parametrize(
    "edit_changes",
    [
        {"target_class": "FHWA2"},
        {"percentage": float("inf")},
        {"basis_class": "BIKE"},
    ],
)
def test_adjust_edits_reject_a_target_class_or_a_percentage_that_is_not_finite(edit_changes: dict) -> None:
    with pytest.raises(ValueError, match="adjust edit is invalid"):
        normalize_class_intervals([_adjust_row(31, -50, 15, edit_changes)])


def test_adjust_edit_shifts_the_volume_of_a_row_that_keeps_the_algorithm_counts() -> None:
    # FHWA3 drops from 31 to 15, so the WT volume drops by 16 too.
    classes = normalize_class_intervals([_adjust_row(31, -50, 15)])
    check_class_volume(_volume(84, 100), classes)
    with pytest.raises(ValueError, match="volume does not match"):
        check_class_volume(_volume(100, 100), classes)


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
        "algorithm_class_counts": {"FHWA2": 8},
        "original_class_counts": {"FHWA2": 8},
        "manual_class_counts": {"FHWA2": 9},
        "applied_class_edits": [],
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


def _manual_payload(movement: str, manual: dict) -> str:
    return json.dumps({"source": "alg_class_report", "movement": movement, "manual_class_counts": manual})


def test_manual_series_only_fills_the_intervals_with_a_manual_count() -> None:
    rows = [
        ("a001", "run-1", SLOT, _manual_payload("WT", {"FHWA2": 9, "FHWA5": None})),
        ("a001", "run-1", datetime(2026, 5, 5, 7, 15), _manual_payload("WT", {})),
        ("a002", "run-1", SLOT, _manual_payload("WT", {"FHWA2": 50})),
        ("a001", "run-0", SLOT, _manual_payload("WT", {"FHWA2": 60})),
        ("a001", "run-1", SLOT, _manual_payload("NT", {"FHWA2": 70})),
        ("a001", "run-1", SLOT, "not json"),
    ]
    series = manual_series_for_file(
        rows,
        loc_index="a001",
        trans_id="run-1",
        intervals=["5/5/2026 7:00", "5/5/2026 7:15"],
        movements=["WT"],
        label_for=_label,
    )
    assert series == {"WT": {"FHWA2": {"values": [9, None]}}}


def test_attach_class_series_adds_manual_series_without_touching_the_algorithm_counts() -> None:
    atr_file = {"intervals": ["5/5/2026 7:00"], "movements": ["WT"]}
    class_rows = [("a001", "run-1", SLOT, "WT", "FHWA2", 8)]
    manual_rows = [("a001", "run-1", SLOT, _manual_payload("WT", {"FHWA2": 11}))]
    attach_class_series(
        atr_file, class_rows, loc_index="a001", trans_id="run-1", label_for=_label, manual_rows=manual_rows
    )
    assert atr_file["class_series"] == {"WT": {"FHWA2": {"values": [8]}}}
    assert atr_file["manual_class_series"] == {"WT": {"FHWA2": {"values": [11]}}}
    plain = {"intervals": ["5/5/2026 7:00"], "movements": ["WT"]}
    attach_class_series(plain, class_rows, loc_index="a001", trans_id="run-1", label_for=_label)
    assert "manual_class_series" not in plain


def test_attach_class_series_skips_a_report_without_class_rows() -> None:
    atr_file = {"intervals": ["5/5/2026 7:00"], "movements": ["WT"]}
    attach_class_series(atr_file, [], loc_index="a001", trans_id="run-1", label_for=_label)
    assert "class_series" not in atr_file
