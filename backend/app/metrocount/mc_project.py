"""MetroCount project reference helpers."""

from __future__ import annotations

# Placeholder dim_proj.project_code for uploads with loc_index only (no user project ID).
METROCOUNT_NO_PROJECT_ID = "NO_PROJ_ID"


def effective_metrocount_project_ref(project_ref: str | None) -> str:
    """Return the project code used for dim_proj / dim_loc scoping."""
    text = (project_ref or "").strip()
    return text or METROCOUNT_NO_PROJECT_ID


def is_metrocount_location_only_project(project_ref: str | None) -> bool:
    return effective_metrocount_project_ref(project_ref) == METROCOUNT_NO_PROJECT_ID
