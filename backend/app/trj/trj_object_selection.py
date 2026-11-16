"""Shared SQL for selecting the highest-confidence class per TRJ transaction."""

TRJ_BEST_OBJECT_LATERAL_SQL = """
SELECT candidate.*
FROM tbl_trans_object candidate
WHERE candidate.job_txn_id = t.job_txn_id
ORDER BY candidate.confidence_value DESC NULLS LAST,
         CASE
           WHEN candidate.confidence_value IS NOT NULL
            AND UPPER(BTRIM(candidate.types)) ~ '^FHWA[[:space:]]*([1-9]|1[0-3])$'
           THEN REGEXP_REPLACE(UPPER(BTRIM(candidate.types)), '[^0-9]', '', 'g')::INTEGER
           ELSE -1
         END DESC,
         candidate.trans_obj_id ASC
LIMIT 1
"""
