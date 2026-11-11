"""All Flow Save: TMC overlay + ATR overwrite, no second ALG copy."""

from datetime import datetime

from app.bt.bt_all_flow_edits import (
    TMC_PAYLOAD_PREFIX,
    interval_key,
    loc_lookup_values,
    merge_overlay_entries,
    normalize_edit,
    normalize_edits,
    save_all_flow_edits,
    tmc_overlay_payload,
)


class FakeResult:
    def __init__(self, rows=None):
        self._rows = list(rows or [])

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class ScriptedConn:
    def __init__(self):
        self.calls = []

    def execute(self, sql, params=None):
        text_sql = str(sql).lower()
        self.calls.append((text_sql, params or {}))
        if "from dim_loc" in text_sql:
            return FakeResult([("loc-001", "001"), ("loc-014", "014"), ("loc-a003", "a003"), ("loc-a004", "a004")])
        if "from dim_job_trans" in text_sql:
            return FakeResult([
                ("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1", "26-1 Cars-001.csv"),
                ("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2", "26-1 HT-014.csv"),
            ])
        if "from dim_vehicle_type" in text_sql:
            return FakeResult([("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1",)])
        if "from tbl_deliv_job_trans" in text_sql and "select" in text_sql:
            return FakeResult([])
        if "from tbl_deliv_object" in text_sql and "select" in text_sql:
            return FakeResult([
                (
                    "obj-a003",
                    "a003",
                    datetime(2026, 5, 5, 7, 0),
                    "NT",
                    '{"source":"alg_report","version":1}',
                    None,
                ),
                (
                    "obj-a004",
                    "a004",
                    datetime(2026, 5, 5, 7, 0),
                    "NT",
                    '{"source":"alg_class_report","version":1}',
                    "FHWA1",
                ),
            ])
        return FakeResult([])


def test_interval_key_treats_padded_and_unpadded_labels_as_the_same_slot():
    assert interval_key("5/13/2026 7:00") == interval_key("05/13/2026 07:00")
    assert interval_key(datetime(2026, 5, 13, 7, 0)) == interval_key("5/13/2026 7:00")


def test_loc_lookup_includes_tmc_padding_and_atr_a_codes():
    tmc = {value.lower() for value in loc_lookup_values("001")}
    assert "001" in tmc
    atr = {value.lower() for value in loc_lookup_values("a003", atr=True)}
    assert "a003" in atr
    assert "003" in atr


def test_normalize_edit_keeps_tmc_and_atr_apart():
    tmc = normalize_edit({
        "study": "tmc", "loc": "001", "interval": "5/5/2026 7:00",
        "movement": "nt", "class_key": "Cars", "value": 12,
    })
    atr = normalize_edit({
        "study": "atr", "loc": "A003", "interval": "5/5/2026 7:00",
        "movement": "NT", "class_key": "", "value": 40,
    })
    assert tmc["loc"] == "001"
    assert tmc["movement"] == "NT"
    assert atr["loc"] == "a003"
    assert normalize_edit({"study": "tmc", "loc": "001", "interval": "nope", "movement": "NT", "value": 1}) is None
    assert normalize_edit({"study": "tmc", "loc": "001", "interval": "5/5/2026 7:00", "movement": "NT", "value": -1}) is None


def test_normalize_edits_last_write_wins_for_the_same_cell():
    items = normalize_edits([
        {"study": "tmc", "loc": "001", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "Cars", "value": 8},
        {"study": "tmc", "loc": "001", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "Cars", "value": 12},
        {"study": "tmc", "loc": "014", "interval": "5/5/2026 7:15", "movement": "ET", "class_key": "HT", "value": 4},
    ])
    assert len(items) == 2
    first = next(item for item in items if item["loc"] == "001")
    assert first["value"] == 12


def test_merge_overlay_keeps_other_locs_and_replaces_the_same_cell():
    existing = [
        {"study": "tmc", "loc": "001", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "Cars", "value": 8},
        {"study": "tmc", "loc": "014", "interval": "5/5/2026 7:00", "movement": "ET", "class_key": "HT", "value": 2},
    ]
    incoming = [
        {"study": "tmc", "loc": "001", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "Cars", "value": 20},
    ]
    merged = merge_overlay_entries(existing, incoming)
    by_loc = {row["loc"]: row["value"] for row in merged}
    assert by_loc["001"] == 20
    assert by_loc["014"] == 2


def test_tmc_payload_prefix_matches_the_saved_json():
    payload = tmc_overlay_payload("5/5/2026 7:00", "Cars")
    assert payload.startswith(TMC_PAYLOAD_PREFIX)
    assert '"class_key":"Cars"' in payload


def test_save_writes_tmc_overlay_and_updates_existing_atr_rows():
    conn = ScriptedConn()
    saved = save_all_flow_edits(
        conn,
        project_code="26-010051",
        edits=[
            {"study": "tmc", "loc": "001", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "Cars", "value": 12},
            {"study": "tmc", "loc": "014", "interval": "5/5/2026 7:00", "movement": "ET", "class_key": "HT", "value": 5},
            {"study": "atr", "loc": "a003", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "", "value": 40},
            {"study": "atr", "loc": "a004", "interval": "5/5/2026 7:00", "movement": "NT", "class_key": "FHWA1", "value": 9},
        ],
        created_by="tester",
    )
    assert saved["ok"] is True
    assert saved["tmc"] == 2
    assert saved["atr"] == 2
    sql = " ".join(call[0] for call in conn.calls)
    assert "insert into tbl_deliv_job_trans" in sql
    assert "insert into tbl_deliv_object" in sql
    assert "update tbl_deliv_object" in sql
    assert "alg_report" in sql
    atr_updates = [params for sql_text, params in conn.calls if sql_text.strip().startswith("update tbl_deliv_object")]
    assert {row["trans_obj_id"] for row in atr_updates} == {"obj-a003", "obj-a004"}
    assert {row["value"] for row in atr_updates} == {40, 9}


def test_save_rejects_an_empty_list():
    try:
        save_all_flow_edits(ScriptedConn(), project_code="26-1", edits=[])
    except ValueError as exc:
        assert "No edited counts" in str(exc)
    else:
        raise AssertionError("expected ValueError")
