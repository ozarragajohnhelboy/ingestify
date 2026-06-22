"""Read BT movement/count fields from tbl_trans_object."""

from __future__ import annotations

BT_JOB_TRANS_OBJECT_JOIN = (
    "LEFT JOIN tbl_trans_object o "
    "ON o.trans_id = t.trans_id "
    "AND (o.job_trans_id = t.id OR (o.job_trans_id IS NULL AND o.trans_object_id = t.id))"
)


def sql_coalesce_movement(*, o: str = "o") -> str:
    return f"{o}.movement"


def sql_coalesce_count_value(*, o: str = "o") -> str:
    return f"{o}.count_value"


def sql_coalesce_entry_name(*, o: str = "o") -> str:
    return f"{o}.entry_name"


def sql_coalesce_exit_name(*, o: str = "o") -> str:
    return f"{o}.exit_name"


def sql_coalesce_types(*, o: str = "o") -> str:
    return f"{o}.types"


def sql_coalesce_speed(*, o: str = "o", t: str = "t") -> str:
    return f"{o}.speed"


def sql_speed(*, o: str = "o") -> str:
    return f"{o}.speed"


def sql_vehicle_type_id(*, o: str = "o") -> str:
    return f"{o}.vehicle_type_id"
