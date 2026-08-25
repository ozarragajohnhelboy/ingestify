"""Shared location-index matching for analytics (BT, TRJ, MetroCount, deliverable).

TRJ stores loc_index as typed (``1``); BT / MetroCount pad to ``001``. Explorer
search must treat those as the same location under a project, without matching
another project's ``001``.
"""

from __future__ import annotations

import re

from app.count_data.lookups import location_index_lookup_values


def sql_location_index_equals(column_sql: str, *, param: str = "loc_index") -> str:
    """SQL: column matches :param exactly or as the same numeric location (1 / 001)."""
    raw = f"BTRIM(COALESCE({column_sql}, ''))"
    needle = f"BTRIM(COALESCE(:{param}, ''))"
    return (
        f"("
        f"LOWER({raw}) = LOWER({needle}) "
        f"OR ("
        f"{raw} ~ '^[0-9]+$' AND {needle} ~ '^[0-9]+$' "
        f"AND COALESCE(NULLIF(LTRIM({raw}, '0'), ''), '0') "
        f"= COALESCE(NULLIF(LTRIM({needle}, '0'), ''), '0')"
        f")"
        f")"
    )


def _sql_filename_token_match(column_sql: str, idx_sql: str) -> str:
    return (
        f"("
        f"LOWER(COALESCE({column_sql}, '')) ~ ('-' || {idx_sql} || E'(\\\\(|\\\\.|$)') "
        f"OR LOWER(COALESCE({column_sql}, '')) ~ ('^' || {idx_sql} || E'([^0-9]|$)')"
        f")"
    )


def sql_filename_matches_loc_index(column_sql: str, *, param: str = "loc_index") -> str:
    """SQL: loc_index appears as a filename token, including 1 ↔ 001 aliases."""
    raw = f"LOWER(BTRIM(COALESCE(:{param}, '')))"
    unpadded = f"COALESCE(NULLIF(LTRIM({raw}, '0'), ''), '0')"
    padded = f"LPAD({unpadded}, GREATEST(LENGTH({unpadded}), 3), '0')"
    return (
        f"("
        f"{_sql_filename_token_match(column_sql, raw)} "
        f"OR ("
        f"{raw} ~ '^[0-9]+$' "
        f"AND ("
        f"{_sql_filename_token_match(column_sql, unpadded)} "
        f"OR {_sql_filename_token_match(column_sql, padded)}"
        f")"
        f")"
        f")"
    )


def sql_path_contains_project_location(
    column_sql: str,
    *,
    project_param: str = "project_code",
    loc_param: str = "loc_index",
) -> str:
    """SQL: ``{project}/{location}/`` appears in a path, with 1 ↔ 001 aliases."""
    col = f"LOWER(REPLACE(COALESCE({column_sql}, ''), '\\', '/'))"
    project = f"LOWER(BTRIM(COALESCE(:{project_param}, '')))"
    raw = f"LOWER(BTRIM(COALESCE(:{loc_param}, '')))"
    unpadded = f"COALESCE(NULLIF(LTRIM({raw}, '0'), ''), '0')"
    padded = f"LPAD({unpadded}, GREATEST(LENGTH({unpadded}), 3), '0')"
    return (
        f"("
        f"POSITION(({project} || '/' || {raw} || '/') IN {col}) > 0 "
        f"OR ("
        f"{raw} ~ '^[0-9]+$' "
        f"AND ("
        f"POSITION(({project} || '/' || {unpadded} || '/') IN {col}) > 0 "
        f"OR POSITION(({project} || '/' || {padded} || '/') IN {col}) > 0"
        f")"
        f")"
        f")"
    )


def _filename_matches_one_token(file_name: str | None, loc_index: str | None) -> bool:
    name = str(file_name or "").strip().lower()
    idx = str(loc_index or "").strip().lower()
    if not name or not idx:
        return False
    if re.search(rf"-{re.escape(idx)}(?:\(|\.|$)", name):
        return True
    if re.search(rf"^{re.escape(idx)}(?:[^0-9]|$)", name):
        return True
    return False


def filename_matches_loc_index(file_name: str | None, loc_index: str | None) -> bool:
    """
    True when loc_index appears as a location token in the filename.

    Matches: Cars-001.csv, Cars-001(9).csv, 26-450017-001.csv, 123 NB.txt
    Also matches 1 ↔ 001 (TRJ stores ``1``, BT/MetroCount pad to ``001``).
    Avoids: 26-450017 Cars-002.csv matching loc_index 001 via project digits (450017).
    """
    candidates = location_index_lookup_values(loc_index) or [str(loc_index or "").strip()]
    return any(_filename_matches_one_token(file_name, candidate) for candidate in candidates)
