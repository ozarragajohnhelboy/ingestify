from app.services.job_trans_indexes import ensure_job_trans_indexes


class _Result:
    def __init__(self, value):
        self._value = value

    def scalar(self):
        return self._value


class _Conn:
    def __init__(self, states):
        self.states = states
        self.sql = []

    def execute(self, statement, params=None):
        sql = str(statement)
        self.sql.append(sql)
        if "indisvalid" in sql:
            return _Result(self.states.get((params or {}).get("name")))
        return _Result(None)


def test_skips_a_valid_index_and_builds_a_missing_one_concurrently():
    conn = _Conn({"idx_dim_job_trans_mc_idem_created_at": True})
    created = ensure_job_trans_indexes(conn, concurrent=True, schema="public")
    assert created == 2
    joined = "\n".join(conn.sql)
    assert "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dim_job_trans_mc_status_created_at" in joined
    assert "idx_dim_job_trans_mc_idem_created_at" not in joined
    assert "DROP INDEX" not in joined


def test_rebuilds_an_invalid_index_outside_a_transaction():
    conn = _Conn({"idx_dim_job_trans_mc_source_created_at": False})
    ensure_job_trans_indexes(conn, concurrent=True, schema="public")
    joined = "\n".join(conn.sql)
    assert 'DROP INDEX CONCURRENTLY IF EXISTS "public"."idx_dim_job_trans_mc_source_created_at"' in joined
    assert "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_dim_job_trans_mc_source_created_at" in joined
