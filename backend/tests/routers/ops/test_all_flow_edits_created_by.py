"""All Flow Save records the signed-in editor in created_by."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime
from types import SimpleNamespace

import pytest

from app.bt.bt_all_flow_edits import save_all_flow_edits
from app.routers import ops


class _Engine:
    @contextmanager
    def begin(self):
        yield object()


def _request(**state):
    return SimpleNamespace(state=SimpleNamespace(**state))


def _put(monkeypatch, request, body_created_by=None):
    captured = {}

    def fake_save(conn, *, project_code, edits, created_by=None):
        captured["created_by"] = created_by
        return {"tmc": 1, "atr": 0}

    monkeypatch.setattr(ops, "get_engine", lambda: _Engine())
    monkeypatch.setattr(ops, "_resolve_proj_row", lambda conn, code: ("id", code))
    monkeypatch.setattr(ops, "save_all_flow_edits", fake_save)
    monkeypatch.setattr(ops, "load_all_flow_saved_edits", lambda conn, code: [])
    body = ops.AllFlowEditsPutRequest(
        project_id="26-010051",
        edits=[{
            "study": "tmc", "loc": "001", "interval": "5/5/2026 7:00",
            "movement": "NT", "class_key": "Cars", "value": 9,
        }],
        created_by=body_created_by,
    )
    ops.put_all_flow_edits(request, body)
    return captured["created_by"]


@pytest.mark.parametrize("name", ["Maria Santos", "Juan dela Cruz"])
def test_put_records_the_signed_in_editor(monkeypatch, name):
    assert _put(monkeypatch, _request(created_by=name)) == name


def test_put_prefers_the_signed_in_name_over_a_name_in_the_body(monkeypatch):
    assert _put(monkeypatch, _request(created_by="Maria Santos"), body_created_by="Someone Else") == "Maria Santos"


def test_put_falls_back_to_the_jwt_profile_name(monkeypatch):
    request = _request(user_info={"name": "Ana Reyes"})
    assert _put(monkeypatch, request) == "Ana Reyes"


class _Result:
    def __init__(self, rows=None):
        self._rows = list(rows or [])

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class _AtrConn:
    """One existing ALG row at a003, 7:00, NT."""

    def __init__(self):
        self.calls = []

    def execute(self, sql, params=None):
        text_sql = str(sql).lower()
        self.calls.append((text_sql, params or {}))
        if "from tbl_deliv_object" in text_sql and "select o.trans_obj_id" in text_sql:
            return _Result([("obj-a003", "a003", datetime(2026, 5, 5, 7, 0), "NT", None, None)])
        return _Result()


def _stamps(conn):
    return [params for sql, params in conn.calls if sql.strip().startswith("update tbl_deliv_job_trans")]


def test_an_in_place_atr_edit_stamps_the_editor_on_the_deliverable_row():
    conn = _AtrConn()
    save_all_flow_edits(
        conn,
        project_code="26-1",
        edits=[{"study": "atr", "loc": "a003", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "", "value": 40}],
        created_by="Maria Santos",
    )
    assert _stamps(conn) == [{"created_by": "Maria Santos", "trans_obj_id": "obj-a003"}]


def test_an_in_place_atr_edit_without_a_name_leaves_created_by_alone():
    conn = _AtrConn()
    save_all_flow_edits(
        conn,
        project_code="26-1",
        edits=[{"study": "atr", "loc": "a003", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "", "value": 40}],
        created_by=None,
    )
    assert _stamps(conn) == []
