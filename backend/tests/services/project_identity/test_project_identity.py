from __future__ import annotations

from app.services.project_identity import parse_project_code


def test_parses_numeric_filename_as_project_id() -> None:
    assert parse_project_code("0004785.txt") == "4785"
    assert parse_project_code("00123") == "123"
    assert parse_project_code("00038275 E.txt") == "38275"


def test_keeps_standard_project_pattern() -> None:
    assert parse_project_code("moved-from-storage/26-360050/001/file.txt") == "26-360050"
