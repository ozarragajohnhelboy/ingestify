-- Phase 3: drop legacy movement/count columns from tbl_job_trans (data lives in tbl_trans_object).
-- Prerequisite: all tbl_job_trans rows linked via trans_object_id (backfill complete).
--
-- Run: python scripts/run_migrate_trans_object_drop_columns.py

DROP INDEX IF EXISTS idx_tbl_job_trans_movement;

ALTER TABLE tbl_job_trans
    DROP COLUMN IF EXISTS entry_name,
    DROP COLUMN IF EXISTS exit_name,
    DROP COLUMN IF EXISTS types,
    DROP COLUMN IF EXISTS movement,
    DROP COLUMN IF EXISTS count_value;
