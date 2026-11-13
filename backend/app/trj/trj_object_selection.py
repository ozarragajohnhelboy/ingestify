"""Shared SQL for selecting the highest-confidence class per TRJ transaction."""

TRJ_BEST_OBJECT_LATERAL_SQL = """
SELECT candidate.*
FROM tbl_trans_object candidate
WHERE candidate.job_txn_id = t.job_txn_id
ORDER BY candidate.confidence_value DESC NULLS LAST, candidate.trans_obj_id ASC
LIMIT 1
"""
