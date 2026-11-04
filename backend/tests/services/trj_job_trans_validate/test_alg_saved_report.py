"""Finished ALG report of a whole project, latest saved run per location."""

import json
from datetime import datetime
from unittest.mock import MagicMock, patch

from app.trj.alg_saved_report import build_project_alg_report, fetch_project_saved_alg_report


def _payload(original: dict, manual: dict, decision: str | None) -> str:
    return json.dumps(
        {
            "source": "alg_report",
            "original_algorithm_counts": original,
            "manual_counts": manual,
            "review_decision": decision,
        }
    )


def _row(loc: str, run: str, saved_at: datetime, minute: int, movement: str, count: int, payload: str) -> tuple:
    return (loc, run, saved_at, datetime(2026, 5, 5, 7, minute), payload, movement, count)


def test_report_groups_movements_per_interval_and_keeps_review_fields() -> None:
    saved_at = datetime(2026, 5, 5, 8, 0)
    payload = _payload({"NT": 4, "ST": 2}, {"NT": 5, "ST": None}, "accepted")
    rows = [
        _row("001", "run-1", saved_at, 0, "NT", 5, payload),
        _row("001", "run-1", saved_at, 0, "ST", 2, payload),
    ]

    report = build_project_alg_report(rows)

    assert report["found"] is True
    assert report["run_trans_id"] == "run-1"
    [location] = report["locations"]
    assert location["location_id"] == "001"
    assert location["movements"] == ["NT", "ST"]
    [interval] = location["intervals"]
    assert interval["interval_start"] == "2026-05-05T07:00:00"
    assert interval["movement_counts"] == {"NT": 5, "ST": 2}
    assert interval["original_algorithm_counts"] == {"NT": 4, "ST": 2}
    assert interval["manual_counts"] == {"NT": 5, "ST": None}
    assert interval["review_decision"] == "accepted"


def test_report_keeps_only_the_run_saved_last_for_each_location() -> None:
    older = datetime(2026, 5, 5, 8, 0)
    newer = datetime(2026, 5, 6, 8, 0)
    payload = _payload({"NT": 1}, {}, None)
    rows = [
        _row("002", "old-run", older, 0, "NT", 1, payload),
        _row("002", "new-run", newer, 0, "NT", 9, payload),
        _row("001", "old-run", older, 0, "NT", 3, payload),
    ]

    report = build_project_alg_report(rows)

    assert [loc["location_id"] for loc in report["locations"]] == ["001", "002"]
    by_loc = {loc["location_id"]: loc for loc in report["locations"]}
    assert by_loc["002"]["run_trans_id"] == "new-run"
    assert by_loc["002"]["intervals"][0]["movement_counts"] == {"NT": 9}
    assert by_loc["001"]["intervals"][0]["movement_counts"] == {"NT": 3}


def test_report_orders_locations_by_number_not_by_text() -> None:
    saved_at = datetime(2026, 5, 5, 8, 0)
    payload = _payload({"NT": 1}, {}, None)
    rows = [_row(loc, "run", saved_at, 0, "NT", 1, payload) for loc in ("010", "002", "001")]

    report = build_project_alg_report(rows)

    assert [loc["location_id"] for loc in report["locations"]] == ["001", "002", "010"]


def test_report_is_not_found_when_nothing_was_finished() -> None:
    report = build_project_alg_report([])
    assert report == {"ok": True, "found": False, "locations": [], "run_trans_id": None}


def test_report_ignores_unreadable_payloads() -> None:
    saved_at = datetime(2026, 5, 5, 8, 0)
    report = build_project_alg_report([_row("001", "run", saved_at, 0, "NT", 4, "alg_report:v1")])

    [interval] = report["locations"][0]["intervals"]
    assert interval["movement_counts"] == {"NT": 4}
    assert interval["manual_counts"] == {}
    assert interval["review_decision"] is None


def test_fetch_wraps_the_project_code() -> None:
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = MagicMock()
    engine.connect.return_value.__exit__.return_value = False
    with patch("app.trj.alg_saved_report.get_engine", return_value=engine):
        with patch("app.trj.alg_saved_report._saved_alg_detail_rows", return_value=[]):
            result = fetch_project_saved_alg_report("26-770145")
    assert result["project_code"] == "26-770145"
    assert result["found"] is False
