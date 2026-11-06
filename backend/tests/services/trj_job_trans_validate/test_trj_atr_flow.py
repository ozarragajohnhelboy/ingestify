"""ATR/ADT through-volumes built from finished ALG report rows."""

from datetime import datetime
from unittest.mock import MagicMock, patch

from app.trj.trj_atr_flow import atr_code_for_zone, atr_flow_file, atr_zones_to_codes, fetch_project_atr_files


def _row(minute: str, movement: str, count: int) -> dict:
    return {"interval_start": f"2026-05-05T07:{minute}:00", "movement": movement, "count_value": count}


def _saved(loc: str, run: str, saved_at: datetime, minute: int, movement: str, count: int) -> tuple:
    return (loc, run, saved_at, datetime(2026, 5, 5, 7, minute), movement, count)


def _engine() -> MagicMock:
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = MagicMock()
    engine.connect.return_value.__exit__.return_value = False
    return engine


def test_atr_flow_file_sums_through_movements_into_15_minute_buckets() -> None:
    rows = [
        _row("01", "NT", 4),
        _row("14", "NT", 6),
        _row("15", "NT", 3),
        _row("20", "ST", 9),
    ]
    built = atr_flow_file(project_code="26-770146", loc_index="a001", rows=rows, run_trans_id="run-1")

    assert built["file_name"] == "26-770146 Volume-a001"
    assert built["source"] == "alg_report"
    assert built["movements"] == ["NT", "ST"]
    assert built["intervals"] == ["5/5/2026 7:00", "5/5/2026 7:15"]
    assert built["series"]["NT"]["values"] == [10, 3]
    assert built["series"]["ST"]["values"] == [0, 9]


def test_atr_flow_file_ignores_turns_and_unknown_movements() -> None:
    rows = [_row("00", "NL", 5), _row("00", "ER", 2), _row("00", None, 1)]
    assert atr_flow_file(project_code="26-770146", loc_index="a001", rows=rows) is None


def test_alg_location_id_is_the_atr_station() -> None:
    assert atr_code_for_zone("001") == "a001"
    assert atr_code_for_zone("1") == "a001"
    assert atr_code_for_zone("a001") == "a001"
    assert atr_code_for_zone("SITE") == ""
    assert atr_zones_to_codes(["001", "a001", "002"]) == [("a001", "a001"), ("a002", "002")]


def test_fetch_reads_saved_alg_location_as_atr_station() -> None:
    saved_at = datetime(2026, 5, 5, 8, 0)
    rows = [_saved("001", "run-1", saved_at, 0, "ET", 7)]

    with patch("app.trj.trj_atr_flow.get_engine", return_value=_engine()):
        with patch("app.trj.trj_atr_flow._saved_alg_rows", return_value=rows):
            files = fetch_project_atr_files("26-770145")

    assert files[0]["loc_index"] == "a001"
    assert files[0]["location_id"] == "001"
    assert files[0]["trans_id"] == "run-1"
    assert files[0]["series"]["ET"]["values"] == [7]


def test_fetch_uses_the_run_saved_last_for_each_location() -> None:
    older = datetime(2026, 5, 5, 8, 0)
    newer = datetime(2026, 5, 6, 8, 0)
    rows = [
        _saved("001", "old-run", older, 0, "NT", 1),
        _saved("001", "new-run", newer, 0, "NT", 5),
        _saved("002", "old-run", older, 0, "NT", 2),
    ]

    with patch("app.trj.trj_atr_flow.get_engine", return_value=_engine()):
        with patch("app.trj.trj_atr_flow._saved_alg_rows", return_value=rows):
            files = fetch_project_atr_files("26-770146")

    by_loc = {f["loc_index"]: f for f in files}
    assert by_loc["a001"]["series"]["NT"]["values"] == [5]
    assert by_loc["a001"]["trans_id"] == "new-run"
    assert by_loc["a002"]["series"]["NT"]["values"] == [2]


def test_fetch_returns_nothing_when_no_alg_report_was_finished() -> None:
    with patch("app.trj.trj_atr_flow.get_engine", return_value=_engine()):
        with patch("app.trj.trj_atr_flow._saved_alg_rows", return_value=[]):
            assert fetch_project_atr_files("26-770146") == []
