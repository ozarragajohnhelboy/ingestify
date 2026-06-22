-- Drop tbl_job_trans.trans_object_id.
-- tbl_trans_object links to tbl_job_trans via trans_id and trans_object_id = tbl_job_trans.id.
-- Prerequisite: tbl_trans_object exists and legacy tbl_job_trans rows were backfilled.
--
-- Run: python scripts/run_migrate_job_trans_drop_trans_object_id.py

-- Remove sequence_index if an earlier draft migration added it.
DROP INDEX IF EXISTS idx_tbl_trans_object_trans_id_sequence;

ALTER TABLE tbl_trans_object
    DROP COLUMN IF EXISTS sequence_index;

-- Repoint existing trans_object PKs to their tbl_job_trans row ids before dropping the link column.
UPDATE tbl_trans_object o
SET trans_object_id = t.id
FROM tbl_job_trans t
WHERE t.trans_object_id = o.trans_object_id
  AND o.trans_object_id IS DISTINCT FROM t.id;

ALTER TABLE tbl_job_trans
    DROP CONSTRAINT IF EXISTS fk_tbl_job_trans_trans_object_id;

DROP INDEX IF EXISTS idx_tbl_job_trans_trans_object_id;

ALTER TABLE tbl_job_trans
    DROP COLUMN IF EXISTS trans_object_id;

-- Enforce 1:1 link: tbl_trans_object.trans_object_id = tbl_job_trans.id
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_tbl_trans_object_job_trans_id'
    ) THEN
        ALTER TABLE tbl_trans_object
            ADD CONSTRAINT fk_tbl_trans_object_job_trans_id
            FOREIGN KEY (trans_object_id)
            REFERENCES tbl_job_trans (id)
            ON DELETE CASCADE;
    END IF;
END $$;
