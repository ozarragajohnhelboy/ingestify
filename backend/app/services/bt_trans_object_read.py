"""Read BT movement/count fields from trans_object with tbl_job_trans fallback (legacy rows)."""

from __future__ import annotations

# Prefer trans_object when tbl_job_trans.trans_object_id is linked; else legacy columns on t.
BT_JOB_TRANS_OBJECT_JOIN = (
    "LEFT JOIN trans_object o ON o.trans_object_id = t.trans_object_id"
)


def sql_coalesce_movement(*, t: str = "t", o: str = "o") -> str:
    return f"COALESCE({o}.movement, {t}.movement)"


def sql_coalesce_count_value(*, t: str = "t", o: str = "o") -> str:
    return f"COALESCE({o}.count_value, {t}.count_value)"


def sql_coalesce_entry_name(*, t: str = "t", o: str = "o") -> str:
    return f"COALESCE({o}.entry_name, {t}.entry_name)"


def sql_coalesce_exit_name(*, t: str = "t", o: str = "o") -> str:
    return f"COALESCE({o}.exit_name, {t}.exit_name)"


def sql_coalesce_types(*, t: str = "t", o: str = "o") -> str:
    return f"COALESCE({o}.types, {t}.types)"
