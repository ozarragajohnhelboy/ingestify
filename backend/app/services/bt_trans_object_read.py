"""Read BT movement/count fields from tbl_trans_object (linked via tbl_job_trans.trans_object_id)."""

from __future__ import annotations

BT_JOB_TRANS_OBJECT_JOIN = (
    "LEFT JOIN tbl_trans_object o ON o.trans_object_id = t.trans_object_id"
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
