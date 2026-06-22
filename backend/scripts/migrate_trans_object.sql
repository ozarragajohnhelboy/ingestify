-- tbl_trans_object: normalized movement / count columns split from tbl_job_trans.
-- Phase 1 only — existing tbl_job_trans columns are kept until backend is updated.
--
-- Run: python scripts/run_migrate_trans_object.py  (from backend/, with DATABASE_URL or DB_SECRET_NAME)

CREATE TABLE IF NOT EXISTS tbl_trans_object (
    trans_object_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trans_id UUID NOT NULL REFERENCES dim_job_trans (trans_id) ON DELETE CASCADE,
    job_trans_id UUID REFERENCES tbl_job_trans (id) ON DELETE CASCADE,
    entry_name VARCHAR,
    exit_name VARCHAR,
    movement VARCHAR,
    types TEXT,
    vehicle_type_id UUID REFERENCES dim_vehicle_type (vehicle_type_id) ON DELETE SET NULL,
    count_value INTEGER,
    speed DOUBLE PRECISION
);

ALTER TABLE tbl_trans_object
    ADD COLUMN IF NOT EXISTS job_trans_id UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'fk_tbl_trans_object_job_trans_id'
    ) THEN
        ALTER TABLE tbl_trans_object
            ADD CONSTRAINT fk_tbl_trans_object_job_trans_id
            FOREIGN KEY (job_trans_id)
            REFERENCES tbl_job_trans (id)
            ON DELETE CASCADE
            NOT VALID;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_trans_object_trans_id
    ON tbl_trans_object (trans_id);

CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_trans_id
    ON tbl_trans_object (job_trans_id);

CREATE INDEX IF NOT EXISTS idx_trans_object_movement
    ON tbl_trans_object (movement);

CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_vehicle_type_id
    ON tbl_trans_object (vehicle_type_id);

ALTER TABLE tbl_job_trans
    ADD COLUMN IF NOT EXISTS trans_object_id UUID;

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

CREATE INDEX IF NOT EXISTS idx_tbl_job_trans_trans_object_id
    ON tbl_job_trans (trans_object_id);

-- Phase 3 (after backfill): python scripts/run_migrate_trans_object_drop_columns.py
-- Drops entry_name, exit_name, types, movement, count_value from tbl_job_trans.
