from __future__ import annotations

from unittest.mock import MagicMock

from app.services import db_schema_migrate as migrate


def _executed_sql(conn: MagicMock) -> list[str]:
    return [str(call_args.args[0]) for call_args in conn.execute.call_args_list]


def test_promote_dim_job_trans_key_skips_not_null_when_already_set(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(migrate, "table_exists", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(migrate, "primary_key_columns", lambda *_args, **_kwargs: ["trans_id"])
    monkeypatch.setattr(migrate, "column_is_nullable", lambda *_args, **_kwargs: False)
    monkeypatch.setattr(migrate, "column_exists", lambda *_args, **_kwargs: False)

    changes = migrate.promote_dim_job_trans_key(conn, schema="public")

    assert "dim_job_trans: trans_id already NOT NULL" in changes
    assert not any("ALTER COLUMN trans_id SET NOT NULL" in sql for sql in _executed_sql(conn))


def test_promote_dim_job_trans_key_sets_not_null_when_needed(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(migrate, "table_exists", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(migrate, "primary_key_columns", lambda *_args, **_kwargs: ["trans_id"])
    monkeypatch.setattr(migrate, "column_is_nullable", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(migrate, "column_exists", lambda *_args, **_kwargs: False)

    changes = migrate.promote_dim_job_trans_key(conn, schema="public")

    assert "dim_job_trans: set trans_id NOT NULL" in changes
    assert any("ALTER COLUMN trans_id SET NOT NULL" in sql for sql in _executed_sql(conn))


def test_upgrade_dim_loc_schema_skips_alter_when_columns_exist(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(migrate, "table_exists", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(migrate, "column_exists", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(migrate, "index_exists", lambda *_args, **_kwargs: True)
    ddl = MagicMock()
    monkeypatch.setattr(migrate, "_ddl_with_lock_retry", ddl)

    migrate.upgrade_dim_loc_schema(conn, schema="public")

    ddl.assert_not_called()
    assert not any("ALTER TABLE" in sql for sql in _executed_sql(conn))


def test_upgrade_dim_loc_schema_adds_missing_payload(monkeypatch) -> None:
    conn = MagicMock()
    monkeypatch.setattr(migrate, "table_exists", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(
        migrate,
        "column_exists",
        lambda _conn, _table, column, schema=None: column != "payload",
    )
    monkeypatch.setattr(migrate, "index_exists", lambda *_args, **_kwargs: True)
    retry = MagicMock()
    monkeypatch.setattr(migrate, "_ddl_with_lock_retry", retry)

    migrate.upgrade_dim_loc_schema(conn, schema="public")

    assert retry.call_count == 1
    sql = retry.call_args.args[1]
    assert "ADD COLUMN IF NOT EXISTS" in sql
    assert "payload" in sql


class _Nested:
    def commit(self):
        return None

    def rollback(self):
        return None


class _Result:
    def __init__(self, value=None):
        self._value = value

    def scalar(self):
        return self._value


class _Conn:
    def __init__(self, *, tables=True, columns=False, indexes=False):
        self.sql = []
        self.tables = tables
        self.columns = columns
        self.indexes = indexes

    def begin_nested(self):
        return _Nested()

    def execute(self, statement, params=None):
        del params
        sql = str(statement)
        self.sql.append(sql)
        if "to_regclass" in sql:
            return _Result("present" if self.tables else None)
        if "information_schema.columns" in sql:
            return _Result(1 if self.columns else None)
        if "relkind = 'i'" in sql or "pg_indexes" in sql:
            return _Result(1 if self.indexes else None)
        return _Result(None)


def test_vehicle_type_schema_uses_trans_object_job_txn_id():
    conn = _Conn(tables=True, columns=False, indexes=False)

    migrate.ensure_vehicle_type_schema(conn)

    sql = "\n".join(conn.sql)
    assert "job_txn_id" in sql
    assert "ADD COLUMN IF NOT EXISTS job_txn_id" in sql
    assert "confidence_value" in sql
    assert "fk_tbl_trans_object_job_txn_id" in sql
    assert "idx_tbl_trans_object_job_txn_id" in sql
    assert "job_trans_id" not in sql


def test_vehicle_type_schema_skips_alter_when_columns_exist():
    conn = _Conn(tables=True, columns=True, indexes=True)

    migrate.ensure_vehicle_type_schema(conn)

    sql = "\n".join(conn.sql)
    assert "ADD COLUMN IF NOT EXISTS" not in sql
    assert "CREATE INDEX IF NOT EXISTS" not in sql
    assert "fk_tbl_trans_object_job_txn_id" in sql
