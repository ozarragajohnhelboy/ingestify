-- Rename trans_object → tbl_trans_object (movement/count normalized table).
-- Safe to re-run: skips when tbl_trans_object already exists.
-- Run: python scripts/run_migrate_rename_trans_object_to_tbl.py

DO $$
BEGIN
    IF to_regclass('public.tbl_trans_object') IS NOT NULL THEN
        RAISE NOTICE 'tbl_trans_object already exists - skipping rename';
        RETURN;
    END IF;

    IF to_regclass('public.trans_object') IS NULL THEN
        RAISE NOTICE 'trans_object not found - creating tbl_trans_object';
        CREATE TABLE tbl_trans_object (
            trans_object_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            trans_id UUID NOT NULL REFERENCES dim_job_trans (trans_id) ON DELETE CASCADE,
            entry_name VARCHAR,
            exit_name VARCHAR,
            movement VARCHAR,
            types TEXT,
            count_value INTEGER
        );
        CREATE INDEX idx_tbl_trans_object_trans_id ON tbl_trans_object (trans_id);
        CREATE INDEX idx_tbl_trans_object_movement ON tbl_trans_object (movement);
        RETURN;
    END IF;

    ALTER TABLE trans_object RENAME TO tbl_trans_object;
END $$;

ALTER INDEX IF EXISTS idx_trans_object_trans_id RENAME TO idx_tbl_trans_object_trans_id;
ALTER INDEX IF EXISTS idx_trans_object_movement RENAME TO idx_tbl_trans_object_movement;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'tbl_trans_object'
          AND indexname = 'idx_tbl_trans_object_trans_id'
    ) THEN
        CREATE INDEX idx_tbl_trans_object_trans_id ON tbl_trans_object (trans_id);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'tbl_trans_object'
          AND indexname = 'idx_tbl_trans_object_movement'
    ) THEN
        CREATE INDEX idx_tbl_trans_object_movement ON tbl_trans_object (movement);
    END IF;
END $$;

ALTER TABLE tbl_job_trans DROP CONSTRAINT IF EXISTS fk_tbl_job_trans_trans_object_id;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_tbl_job_trans_trans_object_id'
    ) THEN
        ALTER TABLE tbl_job_trans
            ADD CONSTRAINT fk_tbl_job_trans_trans_object_id
            FOREIGN KEY (trans_object_id)
            REFERENCES tbl_trans_object (trans_object_id)
            ON DELETE SET NULL;
    END IF;
END $$;
