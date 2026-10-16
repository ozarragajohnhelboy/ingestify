from app.services.vehicle_type_constants import (
    VEHICLE_TYPE_SEED,
    vehicle_type_code_from_label,
    vehicle_type_code_from_worksheet,
)
from app.services.vehicle_type_seed import ensure_vehicle_types_ready


class _Result:
    def __init__(self, value=None, rowcount=0):
        self._value = value
        self.rowcount = rowcount

    def fetchone(self):
        return self._value


class _Conn:
    def __init__(self, *, table=None, count=0, insert_rowcount=0):
        self.sql = []
        self.table = table
        self.count = count
        self.insert_rowcount = insert_rowcount

    def execute(self, statement, params=None):
        del params
        sql = str(statement)
        self.sql.append(sql)
        if "to_regclass" in sql:
            return _Result((self.table,) if self.table else (None,))
        if "COUNT(*)" in sql:
            return _Result((self.count,))
        if "INSERT INTO dim_vehicle_type" in sql:
            return _Result(None, rowcount=self.insert_rowcount)
        return _Result(None)


def test_vehicle_type_seed_includes_trj_and_bt_codes():
    codes = {row["type_code"] for row in VEHICLE_TYPE_SEED}
    assert "FHWA1" in codes
    assert "FHWA13" in codes
    assert "FHWA14" in codes
    assert "FHWA15" in codes
    assert "BT-CARS" in codes
    assert "BT-BIKES" in codes
    assert "BT-E-BIKES" in codes
    assert "BT-PEDS" in codes
    assert "BT-TRUCKS" in codes
    assert "BT-CLASS-01" in codes
    assert "BT-CLASS-13" in codes
    assert "BT-CLASS-14" in codes
    assert "BT-CLASS-15" in codes
    assert "BT-TOTALS" in codes
    assert "BT-SINGLE-UNIT" in codes
    trucks = next(row for row in VEHICLE_TYPE_SEED if row["type_code"] == "BT-TRUCKS")
    assert "HT" not in (trucks.get("legacy_codes") or [])
    ht = next(row for row in VEHICLE_TYPE_SEED if row["type_code"] == "BT-HT")
    assert "HT" in (ht.get("legacy_codes") or [])


def test_nys_class_14_and_15_match_other_fhwa_seed_rows():
    by_code = {row["type_code"]: row for row in VEHICLE_TYPE_SEED}
    for number in (14, 15):
        fhwa = by_code[f"FHWA{number}"]
        assert fhwa["display_name"] == f"FHWA Class {number}"
        assert fhwa["fhwa_number"] == number
        assert fhwa["source_system"] == "trj"
        assert fhwa["legacy_codes"] == [f"FHWA{number}"]
        bt = by_code[f"BT-CLASS-{number:02d}"]
        assert bt["display_name"] == f"BT Class {number}"
        assert bt["fhwa_number"] == number
        assert bt["manual_count_folder"] == f"Class {number}"
        assert f"CLASS-{number}" in bt["legacy_codes"]


def test_vehicle_types_ready_inserts_missing_seed_codes_into_existing_table():
    conn = _Conn(table="dim_vehicle_type", count=1, insert_rowcount=0)

    seeded = ensure_vehicle_types_ready(conn)

    assert seeded == 0
    assert any("INSERT INTO dim_vehicle_type" in sql for sql in conn.sql)


def test_vehicle_types_ready_skips_insert_when_seed_codes_present():
    conn = _Conn(table="dim_vehicle_type", count=len(VEHICLE_TYPE_SEED), insert_rowcount=1)

    seeded = ensure_vehicle_types_ready(conn)

    assert seeded == 0
    assert not any("INSERT INTO dim_vehicle_type" in sql for sql in conn.sql)


def test_vehicle_types_ready_skips_when_table_missing():
    conn = _Conn(table=None)

    seeded = ensure_vehicle_types_ready(conn)

    assert seeded == 0
    sql = "\n".join(conn.sql)
    assert "INSERT INTO dim_vehicle_type" not in sql
    assert "CREATE TABLE" not in sql
    assert "ALTER TABLE" not in sql


def test_vehicle_type_seed_inserts_ignore_existing_type_code():
    from app.services.vehicle_type_seed import ensure_vehicle_types_seeded

    conn = _Conn(insert_rowcount=0)
    seeded = ensure_vehicle_types_seeded(conn)
    assert seeded == 0
    insert_sql = [sql for sql in conn.sql if "INSERT INTO dim_vehicle_type" in sql]
    assert insert_sql
    assert all("ON CONFLICT (type_code) DO NOTHING" in sql for sql in insert_sql)


def test_vehicle_type_code_from_worksheet_data_tabs():
    assert vehicle_type_code_from_worksheet("Data - Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Data - Cars") == "BT-CARS"
    assert vehicle_type_code_from_worksheet("Data - Buses") == "BT-BUSES"
    assert vehicle_type_code_from_worksheet("Data - HT") == "BT-HT"
    assert vehicle_type_code_from_worksheet("Data - Motorcycle") == "BT-MOTORCYCLE"
    assert vehicle_type_code_from_worksheet("Data - Total Trucks") == "BT-TOTAL-TRUCKS"
    assert vehicle_type_code_from_label("Total Trucks") == "BT-TOTAL-TRUCKS"
    assert vehicle_type_code_from_label("Motorcycle") == "BT-MOTORCYCLE"
    assert vehicle_type_code_from_worksheet("Data - Total Bikes") == "BT-TOTAL-BIKES"
    assert vehicle_type_code_from_worksheet("Data - Total Bikes") != vehicle_type_code_from_worksheet("Data - Bikes")
    assert vehicle_type_code_from_worksheet("Data - Total") == "BT-TOTALS"
    assert vehicle_type_code_from_worksheet("Data - Total RTOR") == "BT-TOTAL-RTOR"
    assert vehicle_type_code_from_worksheet("Data - Total Peds") == "BT-TOTAL-PEDS"
    assert vehicle_type_code_from_worksheet("Data - Pedestrians (Crosswalks)") == "BT-PEDS"
    assert vehicle_type_code_from_worksheet("Data - Total Crosswalks Bikes") == "BT-TOTAL-CROSSWALKS-BIKES"
    assert vehicle_type_code_from_worksheet("Data - ZZ New Class") == "BT-ZZ-NEW-CLASS"
    assert vehicle_type_code_from_worksheet("Peak Summary") is None
    assert vehicle_type_code_from_worksheet("HT%") is None


def test_vehicle_type_code_from_worksheet_bare_mode_tabs():
    """Dallas-style peds/bikes tabs are named Pedestrian / Bikes / Scooter, not Data - …"""
    assert vehicle_type_code_from_worksheet("Pedestrian") == "BT-PEDS"
    assert vehicle_type_code_from_worksheet("Car") == "BT-CARS"
    assert vehicle_type_code_from_worksheet("Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Motorized Scooter (XWALK)") == "BT-MOTORIZED-SCOOTER-XWALK"
    assert vehicle_type_code_from_worksheet("Motorized Scooter (TMC)") == "BT-MOTORIZED-SCOOTER-TMC"
    assert vehicle_type_code_from_worksheet("Non-Motorized Scooter (XWALK)") == "BT-NON-MOTORIZED-SCOOTER-XWALK"
    assert vehicle_type_code_from_worksheet("Non-Motorized Scooter (TMC)") == "BT-NON-MOTORIZED-SCOOTER-TMC"
    assert vehicle_type_code_from_worksheet("Non Motorized Scooter (TMC)") == "BT-NON-MOTORIZED-SCOOTER-TMC"
    assert vehicle_type_code_from_worksheet("Scooter") == "BT-SCOOTER"
    assert vehicle_type_code_from_worksheet("Others (XWALK)") == "BT-OTHERS"
    assert vehicle_type_code_from_worksheet("Bikes (XWALK)") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Instructions") is None
    assert vehicle_type_code_from_worksheet("Peak Hour Summary") is None


def test_ebike_label_is_not_bt_bikes():
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    assert vehicle_type_code_from_label("Bike") == "BT-BIKES"
    assert vehicle_type_code_from_label("Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_label("Ebike") == "BT-E-BIKES"
    assert vehicle_type_code_from_label("EBIKE") == "BT-E-BIKES"
    assert vehicle_type_code_from_label("E-Bike") == "BT-E-BIKES"
    assert vehicle_type_code_from_label("E-Bikes") == "BT-E-BIKES"
    assert vehicle_type_code_from_worksheet("Data - Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Data - E-Bikes") == "BT-E-BIKES"
    assert vehicle_type_code_from_worksheet("Ebike") == "BT-E-BIKES"


def test_vehicle_type_code_from_label_empty():
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    assert vehicle_type_code_from_label(None) is None
    assert vehicle_type_code_from_label("") is None
    assert vehicle_type_code_from_label("   ") is None


def test_match_bt_alias_short_exact_and_empty():
    from app.services.vehicle_type_constants import _BT_ALIAS_TO_TYPE_CODE, _match_bt_alias

    assert _match_bt_alias("") is None
    assert _match_bt_alias("HT") == "BT-HT"
    assert _match_bt_alias("CV") == "BT-CV"
    # Short aliases require exact equality — not a substring hit
    assert _match_bt_alias("NIGHT") is None
    # Empty alias keys are skipped
    _BT_ALIAS_TO_TYPE_CODE[""] = "BT-SHOULD-SKIP"
    try:
        assert _match_bt_alias("CARS") == "BT-CARS"
    finally:
        _BT_ALIAS_TO_TYPE_CODE.pop("", None)


def test_vehicle_type_code_from_worksheet_empty_remainder_after_prefix():
    assert vehicle_type_code_from_worksheet(None) is None
    assert vehicle_type_code_from_worksheet("") is None
    # Prefix-only sheet name leaves empty remainder
    assert vehicle_type_code_from_worksheet("Data -") is None
    assert vehicle_type_code_from_worksheet("Data - ") is None
    assert vehicle_type_code_from_worksheet("Total -") is None
