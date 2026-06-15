from app.services.bt_trans_object_read import (
    BT_JOB_TRANS_OBJECT_JOIN,
    sql_coalesce_count_value,
    sql_coalesce_movement,
)


def test_bt_job_trans_object_join_aliases() -> None:
    assert "trans_object o" in BT_JOB_TRANS_OBJECT_JOIN
    assert "t.trans_object_id" in BT_JOB_TRANS_OBJECT_JOIN


def test_sql_coalesce_prefers_trans_object() -> None:
    assert sql_coalesce_movement() == "COALESCE(o.movement, t.movement)"
    assert sql_coalesce_count_value() == "COALESCE(o.count_value, t.count_value)"
