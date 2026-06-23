-- tbl_trans_object: id PK; job_txn_id FK -> tbl_job_trans.id.
-- Run: python scripts/run_migrate_trans_object.py

CREATE TABLE IF NOT EXISTS tbl_trans_object (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_txn_id UUID NOT NULL REFERENCES tbl_job_trans (id) ON DELETE CASCADE,
    entry_name VARCHAR,
    exit_name VARCHAR,
    movement VARCHAR,
    confidence_value DOUBLE PRECISION,
    types TEXT,
    vehicle_type_id UUID,
    count_value INTEGER,
    speed DOUBLE PRECISION
);

CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_job_txn_id
    ON tbl_trans_object (job_txn_id);

CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_movement
    ON tbl_trans_object (movement);

CREATE INDEX IF NOT EXISTS idx_tbl_trans_object_vehicle_type_id
    ON tbl_trans_object (vehicle_type_id);
