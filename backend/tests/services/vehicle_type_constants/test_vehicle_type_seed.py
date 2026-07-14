from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED
from app.services.vehicle_type_seed import ensure_vehicle_type_schema


class _Result:
    def scalar(self):
        return None


class _Conn:
    def __init__(self):
        self.sql = []

    def execute(self, statement, params=None):
        del params
        self.sql.append(str(statement))
        return _Result()


def test_vehicle_type_seed_includes_trj_codes():
    # BT (manual-count CSV) types are no longer pre-seeded — they're auto-registered on
    # upload from whatever CSV filename/folder was actually uploaded (dynamic naming).
    codes = {row["type_code"] for row in VEHICLE_TYPE_SEED}
    assert "FHWA1" in codes
    assert "FHWA13" in codes
    assert not any(code.startswith("BT-") for code in codes)
    assert len(VEHICLE_TYPE_SEED) == 13  # FHWA 1-13 only


def test_vehicle_type_schema_uses_trans_object_job_txn_id():
    conn = _Conn()

    ensure_vehicle_type_schema(conn)

    sql = "\n".join(conn.sql)
    assert "job_txn_id" in sql
    assert "confidence_value" in sql
    assert "fk_tbl_trans_object_job_txn_id" in sql
    assert "idx_tbl_trans_object_job_txn_id" in sql
    assert "job_trans_id" not in sql
