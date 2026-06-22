-- Link tbl_trans_object to tbl_job_trans: job_txn_id = tbl_job_trans.id.
-- Prerequisite: tbl_job_trans.trans_object_id column dropped (final schema).
--
-- Run: python scripts/run_migrate_trans_object_link_job_trans.py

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
