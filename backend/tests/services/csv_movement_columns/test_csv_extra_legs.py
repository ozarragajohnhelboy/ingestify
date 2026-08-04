"""Extra-leg Microtally movement column parsing."""

from pathlib import Path

import pytest

from app.bt.bt_parse import (
    apply_manual_count_folder_types,
    movement_entry_exit,
    parse_csv_for_plot,
    prepare_csv_row_for_insert,
)
from app.bt.bt_movement_columns import (
    is_tmc_movement,
    parse_manual_count_movement,
    tmc_base_movement,
)


@pytest.mark.parametrize(
    ("movement", "base", "approach_leg", "turn_leg", "entry", "exit"),
    [
        ("NT", "NT", None, None, "N", "T"),
        ("NL2", "NL", None, 2, "N", "L2"),
        ("EL2", "EL", None, 2, "E", "L2"),
        ("E2L", "EL", 2, None, "E2", "L"),
        ("E2L2", "EL", 2, 2, "E2", "L2"),
        ("E3L3", "EL", 3, 3, "E3", "L3"),
        ("S2T2", "ST", 2, 2, "S2", "T2"),
        ("E2U2", "EU", 2, 2, "E2", "U2"),
        ("WT2", "WT", None, 2, "W", "T2"),
        ("NU", "NU", None, None, "N", "U"),
    ],
)
def test_parse_extra_leg_movements(movement, base, approach_leg, turn_leg, entry, exit):
    parsed = parse_manual_count_movement(movement)
    assert parsed is not None
    assert parsed["kind"] == "tmc"
    assert parsed["base_tmc"] == base
    assert parsed["approach_leg"] == approach_leg
    assert parsed["turn_leg"] == turn_leg
    assert movement_entry_exit(movement) == (entry, exit)
    assert tmc_base_movement(movement) == base
    assert is_tmc_movement(movement)


@pytest.mark.parametrize(
    ("movement", "base"),
    [
        ("NBL", "NL"),
        ("NBT", "NT"),
        ("NBR", "NR"),
        ("NBU", "NU"),
        ("SBL", "SL"),
        ("SBT", "ST"),
        ("SBR", "SR"),
        ("EBL", "EL"),
        ("EBT", "ET"),
        ("EBR", "ER"),
        ("WBL", "WL"),
        ("WBT", "WT"),
        ("WBR", "WR"),
        ("WBU", "WU"),
    ],
)
def test_parse_synchro_movements(movement, base):
    from app.bt.bt_movement_columns import is_peds_movement, is_plottable_manual_count_column

    parsed = parse_manual_count_movement(movement)
    assert parsed is not None
    assert parsed["kind"] == "tmc"
    assert parsed["base_tmc"] == base
    assert parsed["movement"] == movement
    assert tmc_base_movement(movement) == base
    assert is_tmc_movement(movement)
    assert is_peds_movement(movement) is False
    assert is_plottable_manual_count_column(movement) is True


def test_parse_manual_count_movement_rejects_blank_and_unknown():
    assert parse_manual_count_movement("") is None
    assert parse_manual_count_movement("   ") is None
    assert parse_manual_count_movement("TOTAL") is None
    assert tmc_base_movement("TOTAL") is None
    # Non-tmc (peds) and tmc-with-unknown-base both reject is_tmc_movement
    assert is_tmc_movement("NEB") is False
    assert is_tmc_movement("XX") is False
    assert is_tmc_movement("TOTAL") is False


@pytest.mark.parametrize(
    ("movement", "entry", "exit", "approach_leg"),
    [
        ("NEB", "N", "E", None),
        ("WNB", "W", "N", None),
        ("WSB", "W", "S", None),
        ("W2NB", "W2", "N", 2),
        ("W2SB", "W2", "S", 2),
        ("E3EB", "E3", "E", 3),
        ("DNENB", "DNE", "N", None),
        ("DNESB", "DNE", "S", None),
        ("DNWSB", "DNW", "S", None),
    ],
)
def test_parse_peds_extra_and_diagonal_legs(movement, entry, exit, approach_leg):
    from app.bt.bt_movement_columns import is_peds_movement, is_plottable_manual_count_column

    parsed = parse_manual_count_movement(movement)
    assert parsed is not None
    assert parsed["kind"] == "peds"
    assert parsed["entry_name"] == entry
    assert parsed["exit_name"] == exit
    assert parsed["approach_leg"] == approach_leg
    assert is_peds_movement(movement) is True
    assert is_plottable_manual_count_column(movement) is True
    assert is_tmc_movement(movement) is False


def test_peds_extra_leg_columns_not_flagged_unknown():
    from app.bt.bt_parse import find_unknown_count_column_issues

    csv_bytes = (
        b"TIME,NEB,NWB,W2NB,W2SB,DNENB,DNESB\r\n"
        b"01/01/2024 08:00,1,2,3,4,5,6\r\n"
    ).replace(b"\r\n", b"\n")
    assert find_unknown_count_column_issues(csv_bytes) == []


@pytest.mark.parametrize(
    ("movement", "entry", "exit"),
    [
        ("E2L2", "E2", "L2"),
        ("NL2", "N", "L2"),
        ("S2T2", "S2", "T2"),
        ("EL2", "E", "L2"),
        ("NT2", "N", "T2"),
        ("E2U", "E2", "E2"),
        ("E2U2", "E2", "E2"),
        ("EU2", "E", "E"),
    ],
)
def test_extra_leg_movements_keep_explicit_entry_exit_names(movement, entry, exit):
    row = {
        "movement": movement,
        "entry_name": movement_entry_exit(movement)[0],
        "exit_name": movement_entry_exit(movement)[1],
        "types": ["BT-CARS"],
        "payload": {},
    }
    out = prepare_csv_row_for_insert(row)
    assert out["movement"] == movement
    assert out["entry_name"] == entry
    assert out["exit_name"] == exit


def test_extra_legs_cars_csv_parses_all_movement_columns():
    tests_root = Path(__file__).resolve().parents[2]
    project_root = Path(__file__).resolve().parents[4]
    repo_sample = project_root / "25-120471 Cars-001.csv"
    fixture = tests_root / "fixtures" / "extra_legs_cars_sample.csv"
    csv_path = repo_sample if repo_sample.is_file() else fixture

    data = csv_path.read_bytes()
    object_name = "25-120471/Manual-counts/Cars/25-120471 Cars-001.csv"
    header, rows = parse_csv_for_plot(data, object_name=object_name, filename=csv_path.name)

    assert header.get("location_code") == "25-120471-501"
    movements = {row["movement"] for row in rows}
    assert "E2L2" in movements
    assert "S2T2" in movements
    assert "NL2" in movements

    e2l2 = next(row for row in rows if row["movement"] == "E2L2")
    assert e2l2["types"] == ["BT-CARS"]
    assert e2l2["payload"]["movement_base"] == "EL"
    assert e2l2["payload"]["approach_leg"] == 2
    assert e2l2["payload"]["turn_leg"] == 2

    stamped = apply_manual_count_folder_types(rows, object_name)
    assert all(row["types"] == ["BT-CARS"] for row in stamped)

    if csv_path == repo_sample:
        assert len(rows) == 48 * 35
    else:
        assert len(rows) == 2 * 6
