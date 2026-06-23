-- Drop redundant tbl_trans_object.trans_id; rename trans_object_id -> job_txn_id.
-- Link to tbl_job_trans remains: job_txn_id FK -> tbl_job_trans.id (1:1).
--
-- Run: python scripts/run_migrate_trans_object_drop_trans_id_rename_job_txn_id.py

DROP INDEX IF EXISTS idx_tbl_trans_object_trans_id;
DROP INDEX IF EXISTS idx_trans_object_trans_id;

ALTER TABLE tbl_trans_object
    DROP CONSTRAINT IF EXISTS trans_object_trans_id_fkey;

ALTER TABLE tbl_trans_object
    DROP COLUMN IF EXISTS trans_id;

ALTER TABLE tbl_trans_object
    DROP CONSTRAINT IF EXISTS fk_tbl_trans_object_job_trans_id;

ALTER TABLE tbl_trans_object
    RENAME COLUMN trans_object_id TO job_txn_id;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_tbl_trans_object_job_txn_id'
    ) THEN
        ALTER TABLE tbl_trans_object
            ADD CONSTRAINT fk_tbl_trans_object_job_txn_id
            FOREIGN KEY (job_txn_id)
            REFERENCES tbl_job_trans (id)
            ON DELETE CASCADE;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_txn_id
    ON tbl_trans_object (job_txn_id);
