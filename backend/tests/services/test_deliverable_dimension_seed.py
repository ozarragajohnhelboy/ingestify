from __future__ import annotations

from unittest.mock import MagicMock, call

from app.services import db_schema_migrate as migrate


def _conn_with_exists(exists: bool) -> MagicMock:
    conn = MagicMock()
    conn.execute.return_value.scalar.return_value = exists
    return conn


def setup_function() -> None:
    migrate.reset_deliverable_dimension_runtime_seed_cache()


def test_seed_for_request_skips_when_tables_missing(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(migrate, "deliverable_dimension_tables_exist", lambda *_args, **_kwargs: False)
    seed = MagicMock()
    monkeypatch.setattr(migrate, "seed_deliverable_dimensions", seed)

    migrate.seed_deliverable_dimensions_for_request(conn, schema="public")

    seed.assert_not_called()


def test_seed_for_request_reseeds_when_dim_table_empty(monkeypatch) -> None:
    conn = _conn_with_exists(False)
    monkeypatch.setattr(migrate, "deliverable_dimension_tables_exist", lambda *_args, **_kwargs: True)
    seed = MagicMock()
    monkeypatch.setattr(migrate, "seed_deliverable_dimensions", seed)

    migrate.seed_deliverable_dimensions_for_request(conn, schema="public")

    seed.assert_called_once_with(conn, schema="public")
    assert "public" not in migrate._runtime_seed_verified


def test_seed_for_request_skips_when_already_populated(monkeypatch) -> None:
    conn = _conn_with_exists(True)
    monkeypatch.setattr(migrate, "deliverable_dimension_tables_exist", lambda *_args, **_kwargs: True)
    seed = MagicMock()
    monkeypatch.setattr(migrate, "seed_deliverable_dimensions", seed)

    migrate.seed_deliverable_dimensions_for_request(conn, schema="public")

    seed.assert_not_called()
    assert "public" in migrate._runtime_seed_verified


def test_seed_for_request_uses_cache_when_populated(monkeypatch) -> None:
    conn = _conn_with_exists(True)
    monkeypatch.setattr(migrate, "deliverable_dimension_tables_exist", lambda *_args, **_kwargs: True)
    seed = MagicMock()
    monkeypatch.setattr(migrate, "seed_deliverable_dimensions", seed)
    migrate._runtime_seed_verified.add("public")

    migrate.seed_deliverable_dimensions_for_request(conn, schema="public")

    seed.assert_not_called()


def test_seed_for_request_invalidates_cache_after_truncate(monkeypatch) -> None:
    conn = _conn_with_exists(False)
    monkeypatch.setattr(migrate, "deliverable_dimension_tables_exist", lambda *_args, **_kwargs: True)
    seed = MagicMock()
    monkeypatch.setattr(migrate, "seed_deliverable_dimensions", seed)
    migrate._runtime_seed_verified.add("public")

    migrate.seed_deliverable_dimensions_for_request(conn, schema="public")

    seed.assert_called_once()
    assert "public" not in migrate._runtime_seed_verified


def test_cleanup_legacy_directions_touches_fact_table(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(
        migrate,
        "table_exists",
        lambda _conn, table, _schema: table in {"tbl_deliverable", "dim_deliv_direction"},
    )

    migrate._cleanup_legacy_deliverable_directions(conn, schema="public")

    sql_calls = [str(call_args.args[0]) for call_args in conn.execute.call_args_list]
    assert any("UPDATE" in sql and "tbl_deliverable" in sql for sql in sql_calls)
    assert any("DELETE FROM" in sql and "dim_deliv_direction" in sql for sql in sql_calls)


def test_insert_deliverable_dimension_rows_does_not_touch_fact_table(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(migrate, "deliverable_bin_seed_rows", lambda: [])

    migrate._insert_deliverable_dimension_rows(conn, schema="public")

    sql_calls = [str(call_args.args[0]) for call_args in conn.execute.call_args_list]
    assert sql_calls
    assert not any("tbl_deliverable" in sql for sql in sql_calls)
    assert all("INSERT INTO" in sql for sql in sql_calls)


def test_deliverable_dimension_seed_strings_are_ascii() -> None:
    """psycopg2 executemany can fail when seed params contain non-ASCII text."""
    conn = MagicMock()
    captured_params: list[dict[str, str]] = []

    def _capture_execute(statement, params=None, **_kwargs):
        if isinstance(params, list):
            captured_params.extend(params)
        elif isinstance(params, dict):
            captured_params.append(params)
        result = MagicMock()
        result.scalar.return_value = None
        return result

    conn.execute.side_effect = _capture_execute
    migrate._insert_deliverable_dimension_rows(conn, schema="public")

    for row in captured_params:
        for value in row.values():
            if isinstance(value, str):
                value.encode("ascii")
