from __future__ import annotations

from app.services.metrocount_project import (
    METROCOUNT_NO_PROJECT_ID,
    effective_metrocount_project_ref,
    is_metrocount_location_only_project,
)


def test_effective_metrocount_project_ref_uses_placeholder_when_empty() -> None:
    assert effective_metrocount_project_ref(None) == METROCOUNT_NO_PROJECT_ID
    assert effective_metrocount_project_ref("") == METROCOUNT_NO_PROJECT_ID
    assert effective_metrocount_project_ref("   ") == METROCOUNT_NO_PROJECT_ID


def test_effective_metrocount_project_ref_keeps_real_project() -> None:
    assert effective_metrocount_project_ref("26-360050") == "26-360050"
    assert effective_metrocount_project_ref(" 26-360050 ") == "26-360050"


def test_is_metrocount_location_only_project() -> None:
    assert is_metrocount_location_only_project(None) is True
    assert is_metrocount_location_only_project("26-360050") is False
