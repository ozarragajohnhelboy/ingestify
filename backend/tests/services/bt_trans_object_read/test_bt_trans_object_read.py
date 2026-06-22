from app.services.bt_trans_object_read import (
    BT_JOB_TRANS_OBJECT_JOIN,
    sql_coalesce_count_value,
    sql_coalesce_movement,
    sql_coalesce_speed,
    sql_vehicle_type_id,
)


def test_bt_job_trans_object_join_aliases() -> None:
    assert "tbl_trans_object o" in BT_JOB_TRANS_OBJECT_JOIN
    assert "o.trans_id = t.trans_id" in BT_JOB_TRANS_OBJECT_JOIN
    assert "o.job_trans_id = t.id" in BT_JOB_TRANS_OBJECT_JOIN
    assert "o.trans_object_id = t.id" in BT_JOB_TRANS_OBJECT_JOIN


def test_sql_coalesce_reads_trans_object() -> None:
    assert sql_coalesce_movement() == "o.movement"
    assert sql_coalesce_count_value() == "o.count_value"
    assert sql_coalesce_speed() == "o.speed"
    assert sql_vehicle_type_id() == "o.vehicle_type_id"
