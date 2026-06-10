"""db_plotter helpers: re-upload should update, not duplicate."""

from unittest.mock import patch

from app.services import db_plotter
from app.services.db_plotter import _dim_loc_update_sets


@patch("app.services.db_plotter._dim_loc_has", return_value=False)
def test_dim_loc_update_sets_includes_streets_on_reupload(_mock_dim_loc_has):
    """Street columns are always updated; schema checks are mocked (no DB/GCS env)."""
    sets, params = _dim_loc_update_sets(
        location_index="001",
        ns="Main St",
        ew="Oak Ave",
        city="Toronto",
        source_file="26-430064_Locations_List.xls",
    )
    assert "loc_street_ns = :ns" in sets
    assert "loc_street_ew = :ew" in sets
    assert params["ns"] == "Main St"
    assert params["ew"] == "Oak Ave"


def test_ensure_dim_loc_skips_blank_street_lookup(monkeypatch):
    class FakeConn:
        def __init__(self):
            self.calls = []

        def execute(self, stmt, params):
            self.calls.append(str(stmt))
            return type("Result", (), {"fetchone": lambda self: None})()

    conn = FakeConn()
    street_lookup_called = {"value": False}

    monkeypatch.setattr(db_plotter, "_find_loc_id_by_index", lambda *_a, **_k: None)
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: None)

    def _street_lookup(*_a, **_k):
        street_lookup_called["value"] = True
        return None

    monkeypatch.setattr(db_plotter, "_find_loc_id_by_streets", _street_lookup)
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda _col: False)

    db_plotter._ensure_dim_loc_location_index(
        conn,
        proj_id="11111111-1111-1111-1111-111111111111",
        location_index="4785",
        ns="",
        ew="",
        city=None,
        source_file="00004785.prn",
        dim_payload={"location_index": "4785"},
    )

    assert street_lookup_called["value"] is False
    assert any("INSERT INTO dim_loc" in sql for sql in conn.calls)


def test_ensure_dim_loc_updates_by_source_file(monkeypatch):
    class FakeConn:
        def __init__(self):
            self.calls = []

        def execute(self, stmt, params):
            self.calls.append(str(stmt))
            return type("Result", (), {"fetchone": lambda self: None})()

    conn = FakeConn()
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_index", lambda *_a, **_k: None)
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    monkeypatch.setattr(
        db_plotter,
        "_find_loc_id_by_streets",
        lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("street lookup should not run")),
    )
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda _col: False)

    loc_id = db_plotter._ensure_dim_loc_location_index(
        conn,
        proj_id="11111111-1111-1111-1111-111111111111",
        location_index="4785",
        ns="",
        ew="",
        city=None,
        source_file="00004785.prn",
        dim_payload={"location_index": "4785"},
    )

    assert loc_id == "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    assert any("UPDATE dim_loc SET" in sql for sql in conn.calls)
