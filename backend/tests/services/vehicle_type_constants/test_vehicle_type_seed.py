from app.services.vehicle_type_constants import (
    VEHICLE_TYPE_SEED,
    vehicle_type_code_from_worksheet,
)
from app.services.vehicle_type_seed import ensure_vehicle_type_schema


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

    ensure_vehicle_type_schema(conn)

    sql = "\n".join(conn.sql)
    assert "job_txn_id" in sql
    assert "ADD COLUMN IF NOT EXISTS job_txn_id" in sql
    assert "confidence_value" in sql
    assert "fk_tbl_trans_object_job_txn_id" in sql
    assert "idx_tbl_trans_object_job_txn_id" in sql
    assert "job_trans_id" not in sql


def test_vehicle_type_schema_skips_alter_when_columns_exist():
    conn = _Conn(tables=True, columns=True, indexes=True)

    ensure_vehicle_type_schema(conn)

    sql = "\n".join(conn.sql)
    assert "ADD COLUMN IF NOT EXISTS" not in sql
    assert "CREATE INDEX IF NOT EXISTS" not in sql
    assert "fk_tbl_trans_object_job_txn_id" in sql


def test_vehicle_type_seed_includes_trj_and_bt_codes():
    codes = {row["type_code"] for row in VEHICLE_TYPE_SEED}
    assert "FHWA1" in codes
    assert "FHWA13" in codes
    assert "BT-CARS" in codes
    assert "BT-BIKES" in codes
    assert "BT-PEDS" in codes
    assert "BT-TRUCKS" in codes
    assert "BT-CLASS-01" in codes
    assert "BT-CLASS-13" in codes
    assert "BT-TOTALS" in codes
    assert "BT-SINGLE-UNIT" in codes
    trucks = next(row for row in VEHICLE_TYPE_SEED if row["type_code"] == "BT-TRUCKS")
    assert "HT" in (trucks.get("legacy_codes") or [])


def test_vehicle_type_schema_uses_trans_object_job_txn_id():
    conn = _Conn()

    ensure_vehicle_type_schema(conn)

    sql = "\n".join(conn.sql)
    assert "job_txn_id" in sql
    assert "confidence_value" in sql
    assert "fk_tbl_trans_object_job_txn_id" in sql
    assert "idx_tbl_trans_object_job_txn_id" in sql
    assert "job_trans_id" not in sql


def test_vehicle_type_code_from_worksheet_data_tabs():
    assert vehicle_type_code_from_worksheet("Data - Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Data - Cars") == "BT-CARS"
    assert vehicle_type_code_from_worksheet("Data - Buses") == "BT-BUSES"
    assert vehicle_type_code_from_worksheet("Data - HT") == "BT-TRUCKS"
    assert vehicle_type_code_from_worksheet("Data - Total Trucks") == "BT-TRUCKS"
    assert vehicle_type_code_from_worksheet("Data - Total Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Data - Total") == "BT-TOTALS"
    assert vehicle_type_code_from_worksheet("Data - Total RTOR") == "BT-RTOR"
    assert vehicle_type_code_from_worksheet("Data - Total Peds") == "BT-PEDS"
    assert vehicle_type_code_from_worksheet("Data - Pedestrians (Crosswalks)") == "BT-PEDS"
    assert vehicle_type_code_from_worksheet("Data - Total Crosswalks Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Peak Summary") is None
    assert vehicle_type_code_from_worksheet("HT%") is None


def test_vehicle_type_code_from_worksheet_bare_mode_tabs():
    """Dallas-style peds/bikes tabs are named Pedestrian / Bikes / Scooter, not Data - …"""
    assert vehicle_type_code_from_worksheet("Pedestrian") == "BT-PEDS"
    assert vehicle_type_code_from_worksheet("Car") == "BT-CARS"
    assert vehicle_type_code_from_worksheet("Bikes") == "BT-BIKES"
    assert vehicle_type_code_from_worksheet("Motorized Scooter (XWALK)") == "BT-SCOOTER"
    assert vehicle_type_code_from_worksheet("Motorized Scooter (TMC)") == "BT-SCOOTER"
    assert vehicle_type_code_from_worksheet("Non-Motorized Scooter (XWALK)") == "BT-SCOOTER"
    assert vehicle_type_code_from_worksheet("Others (XWALK)") == "BT-OTHERS"
    assert vehicle_type_code_from_worksheet("Instructions") is None
    assert vehicle_type_code_from_worksheet("Peak Hour Summary") is None


def test_vehicle_type_code_from_label_empty():
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    assert vehicle_type_code_from_label(None) is None
    assert vehicle_type_code_from_label("") is None
    assert vehicle_type_code_from_label("   ") is None


def test_match_bt_alias_short_exact_and_empty():
    from app.services.vehicle_type_constants import _BT_ALIAS_TO_TYPE_CODE, _match_bt_alias

    assert _match_bt_alias("") is None
    assert _match_bt_alias("HT") == "BT-TRUCKS"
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
