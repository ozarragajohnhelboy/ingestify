from __future__ import annotations

from app.services.project_identity import parse_project_code, parse_zone_code, project_name_from_input


def test_parse_zone_from_csv_totals_filename() -> None:
    assert parse_zone_code("26-430064_Totals-001.csv") == "001"


def test_parse_zone_from_project_code_suffix() -> None:
    assert parse_zone_code("26-430064-012.trj") == "012"


def test_parse_project_code_from_trj_filename() -> None:
    assert parse_project_code("2024-01-15_430064.trj") == "24-430064"


def test_project_name_from_input_prefers_explicit_value() -> None:
    assert project_name_from_input("my-folder/", fallback_code="26-001") == "my-folder"


def test_project_name_falls_back_to_code() -> None:
    assert project_name_from_input(None, fallback_code="26-001") == "26-001"
