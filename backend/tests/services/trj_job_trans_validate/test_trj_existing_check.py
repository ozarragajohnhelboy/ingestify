from datetime import datetime
from unittest.mock import MagicMock, patch

from app.trj.trj_validate import check_existing_trj_uploads, _normalize_trj_prefix


def test_normalize_trj_prefix() -> None:
    assert _normalize_trj_prefix(" Foo/Bar/ ") == "foo/bar"
    assert _normalize_trj_prefix("a\\b\\c") == "a/b/c"


def test_check_existing_trj_uploads_by_project_location() -> None:
    conn = MagicMock()
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = conn
    engine.connect.return_value.__exit__.return_value = False

    with patch("app.trj.trj_validate.get_engine", return_value=engine):
        with patch(
            "app.trj.trj_validate._latest_trj_run",
            return_value={
                "trans_id": "run-1",
                "created_at": datetime(2026, 8, 5, 1, 0, 0),
                "payload": {
                    "source_prefix": "Test1000",
                    "extra_params": {"project_id": "26-567678", "location_id": "001"},
                },
            },
        ):
            result = check_existing_trj_uploads(
                project_id="26-567678",
                location_id="001",
            )

    assert result["exists"] is True
    assert len(result["matches"]) == 1
    assert result["matches"][0]["run_trans_id"] == "run-1"
    assert result["matches"][0]["matched_by"] == "project_location"
    assert result["matches"][0]["project_id"] == "26-567678"


def test_check_existing_trj_uploads_empty_without_engine() -> None:
    with patch("app.trj.trj_validate.get_engine", return_value=None):
        result = check_existing_trj_uploads(project_id="26-567678", location_id="001")
    assert result == {"exists": False, "matches": []}
