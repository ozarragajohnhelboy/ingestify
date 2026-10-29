"""db_plotter helpers: re-upload should update, not duplicate."""

from unittest.mock import patch

from app.bt import bt_persist as db_plotter
from app.bt.bt_persist import (
    _canonical_location_index,
    _dim_loc_update_sets,
    _location_index_lookup_values,
    ensure_dim_loc_for_csv,
    ensure_dim_loc_for_metrocount,
)


@patch("app.bt.bt_persist._dim_loc_has", return_value=True)
def test_dim_loc_update_sets_payload_preserves_unicode_filename(_mock_dim_loc_has):
    """KMZ/BT filenames with ñ must not use \\uXXXX JSON escapes (breaks SQL_ASCII jsonb)."""
    filename = "25-140415_South Miañi, FL_Map V1.0(4).kmz"
    sets, params = _dim_loc_update_sets(
        location_index="001",
        ns="",
        ew="",
        city=None,
        source_file=filename,
        dim_payload={
            "location_index": "001",
            "lat": 25.70130229602486,
            "lng": -80.2932904844638,
            "source": "kmz",
            "study_type": "TMC",
            "kmz_name": "TMC-001 (2 PERSON)",
            "source_file": filename,
        },
    )
    assert "payload = COALESCE(payload, '{}'::jsonb) || CAST(:payload AS jsonb)" in sets
    payload_json = params["payload"]
    assert "Miañi" in payload_json
    assert "\\u00f1" not in payload_json


@patch("app.bt.bt_persist._dim_loc_has", return_value=False)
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


class _StatefulDimLocConn:
    """Minimal in-memory dim_loc for MetroCount dedupe tests."""

    def __init__(self) -> None:
        self.rows: list[dict] = []
        self.lock_calls = 0

    def execute(self, stmt, params=None):
        sql = str(stmt)
        params = params or {}

        if "pg_advisory_xact_lock" in sql:
            self.lock_calls += 1
            return type("Result", (), {"fetchone": lambda self: (True,)})()

        if "SELECT loc_id::text FROM dim_loc" in sql and "loc_index = :idx" in sql:
            idx = params.get("idx")
            matches = [row for row in self.rows if row.get("loc_index") == idx]
            if matches:
                matches.sort(key=lambda row: (row.get("created_at") or "", row["loc_id"]))
                return type("Result", (), {"fetchone": lambda self: (matches[0]["loc_id"],)})()
            return type("Result", (), {"fetchone": lambda self: None})()

        if "INSERT INTO dim_loc" in sql:
            self.rows.append(
                {
                    "loc_id": params["loc_id"],
                    "proj_id": params["proj_id"],
                    "loc_index": params.get("idx"),
                    "loc_street_ns": params.get("ns"),
                    "loc_street_ew": params.get("ew"),
                    "loc_city": params.get("city"),
                    "payload": params.get("payload"),
                    "created_at": "",
                }
            )
            return type("Result", (), {"fetchone": lambda self: None})()

        if "UPDATE dim_loc SET" in sql:
            loc_id = params.get("loc_id")
            for row in self.rows:
                if row["loc_id"] == loc_id:
                    if "idx" in params:
                        row["loc_index"] = params["idx"]
                    if "ns" in params:
                        row["loc_street_ns"] = params["ns"]
                    if "ew" in params:
                        row["loc_street_ew"] = params["ew"]
                    if "city" in params:
                        row["loc_city"] = params["city"]
                    if "payload" in params:
                        row["payload"] = params["payload"]
            return type("Result", (), {"fetchone": lambda self: None})()

        return type("Result", (), {"fetchone": lambda self: None})()


def test_ensure_metrocount_dim_loc_deduplicates_nb_sb(monkeypatch):
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: None)

    loc_nb = ensure_dim_loc_for_metrocount(
        conn,
        proj_id=proj_id,
        location_index="123",
        source_file="123 NB.txt",
        site_name="123 NB",
    )
    loc_sb = ensure_dim_loc_for_metrocount(
        conn,
        proj_id=proj_id,
        location_index="123",
        source_file="123 SB.txt",
        site_name="123 SB",
    )

    assert loc_nb == loc_sb
    assert len(conn.rows) == 1
    assert conn.rows[0]["loc_index"] == "123"
    assert conn.lock_calls == 2


def test_ensure_metrocount_dim_loc_skips_source_file_dedupe(monkeypatch):
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    source_file_lookup = {"calls": 0}
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})

    def _source_lookup(*_a, **_k):
        source_file_lookup["calls"] += 1
        return None

    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", _source_lookup)

    ensure_dim_loc_for_metrocount(
        conn,
        proj_id=proj_id,
        location_index="123",
        source_file="123 NB.txt",
    )
    ensure_dim_loc_for_metrocount(
        conn,
        proj_id=proj_id,
        location_index="123",
        source_file="123 SB.txt",
    )

    assert source_file_lookup["calls"] == 0
    assert len(conn.rows) == 1


def test_locations_list_inserts_each_row_for_same_source_file(monkeypatch):
    """Each Locations List row must get its own dim_loc (not collapse via source_file)."""
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    source_file = "26-470119 Locations List.xlsx"
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_streets", lambda *_a, **_k: None)
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: None)

    for idx, ns, ew in [("001", "Rankin Rd", "Main St"), ("002", "Oak Ave", "Pine St"), ("003", "Elm St", "Maple Dr")]:
        db_plotter._ensure_dim_loc_location_index(
            conn,
            proj_id=proj_id,
            location_index=idx,
            ns=ns,
            ew=ew,
            city="Houston",
            source_file=source_file,
            dim_payload={"location_index": idx, "source": "locations_list", "source_file": source_file},
            dedupe_by_index_only=True,
        )

    assert len(conn.rows) == 3
    assert {row["loc_index"] for row in conn.rows} == {"001", "002", "003"}


def test_locations_list_without_index_dedupe_collapses_same_source_file(monkeypatch):
    """Regression: source_file dedupe must not apply to multi-row Locations List uploads."""
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    source_file = "26-470119 Locations List.xlsx"
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_streets", lambda *_a, **_k: None)
    monkeypatch.setattr(
        db_plotter,
        "_find_loc_id_by_source_file",
        lambda *_a, **_k: conn.rows[0]["loc_id"] if conn.rows else None,
    )

    for idx, ns, ew in [("001", "Rankin Rd", "Main St"), ("002", "Oak Ave", "Pine St")]:
        db_plotter._ensure_dim_loc_location_index(
            conn,
            proj_id=proj_id,
            location_index=idx,
            ns=ns,
            ew=ew,
            city="Houston",
            source_file=source_file,
            dim_payload={"location_index": idx, "source": "locations_list", "source_file": source_file},
            dedupe_by_index_only=False,
        )

    assert len(conn.rows) == 1
    assert conn.rows[0]["loc_index"] == "002"


def test_ensure_csv_dim_loc_creates_index_only_stub(monkeypatch):
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: None)

    loc_id = ensure_dim_loc_for_csv(
        conn,
        proj_id=proj_id,
        location_index="001",
        source_file="26-450017 Bikes-001.csv",
    )

    assert loc_id
    assert len(conn.rows) == 1
    row = conn.rows[0]
    assert row["loc_index"] == "001"
    assert row["loc_street_ns"] is None
    assert row["loc_street_ew"] is None
    assert row["loc_city"] is None
    assert '"source": "csv"' in row["payload"]


def test_ensure_csv_dim_loc_deduplicates_vehicle_types(monkeypatch):
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: None)

    loc_bikes = ensure_dim_loc_for_csv(
        conn,
        proj_id=proj_id,
        location_index="001",
        source_file="26-450017 Bikes-001.csv",
    )
    loc_cars = ensure_dim_loc_for_csv(
        conn,
        proj_id=proj_id,
        location_index="001",
        source_file="26-450017 Cars-001.csv",
    )

    assert loc_bikes == loc_cars
    assert len(conn.rows) == 1


def test_locations_list_enriches_csv_dim_loc_stub(monkeypatch):
    conn = _StatefulDimLocConn()
    proj_id = "11111111-1111-1111-1111-111111111111"
    monkeypatch.setattr(db_plotter, "refresh_dim_loc_schema_cache", lambda: frozenset({"loc_index", "payload"}))
    monkeypatch.setattr(db_plotter, "_dim_loc_has", lambda col: col in {"loc_index", "payload"})
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_source_file", lambda *_a, **_k: None)
    monkeypatch.setattr(db_plotter, "_find_loc_id_by_streets", lambda *_a, **_k: None)

    stub_id = ensure_dim_loc_for_csv(
        conn,
        proj_id=proj_id,
        location_index="001",
        source_file="26-450017 Bikes-001.csv",
    )
    enriched_id = db_plotter._ensure_dim_loc_location_index(
        conn,
        proj_id=proj_id,
        location_index="001",
        ns="Main St",
        ew="Oak Ave",
        city="Springfield",
        source_file="26-450017 Locations List.xls",
        dim_payload={"location_index": "001", "source": "locations_list", "source_file": "26-450017 Locations List.xls"},
        dedupe_by_index_only=True,
    )

    assert stub_id == enriched_id
    assert len(conn.rows) == 1
    row = conn.rows[0]
    assert row["loc_street_ns"] == "Main St"
    assert row["loc_street_ew"] == "Oak Ave"
    assert row["loc_city"] == "Springfield"


def test_canonical_atr_index_does_not_collapse_to_tmc() -> None:
    assert _canonical_location_index("a001") == "a001"
    assert _canonical_location_index("A1") == "a001"
    assert _canonical_location_index("001") == "001"
    lookup = _location_index_lookup_values("a001")
    assert "a001" in lookup
    assert "001" not in lookup
