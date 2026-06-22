-- tbl_trans_object: id PK; job_txn_id FK -> tbl_job_trans.id (not PK).
-- Dedupe duplicate vehicle_type_id foreign keys.
--
-- Run: python scripts/run_migrate_trans_object_id_pk_dedupe_fks.py

-- 1) Keep one FK on vehicle_type_id; drop auto-named duplicates.
DO $$
DECLARE
    r RECORD;
    keep_name text := 'fk_tbl_trans_object_vehicle_type_id';
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = keep_name
    ) THEN
        ALTER TABLE tbl_trans_object
            ADD CONSTRAINT fk_tbl_trans_object_vehicle_type_id
            FOREIGN KEY (vehicle_type_id)
            REFERENCES dim_vehicle_type (vehicle_type_id)
            ON DELETE SET NULL;
    END IF;

    FOR r IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE nsp.nspname = 'public'
          AND rel.relname = 'tbl_trans_object'
          AND con.contype = 'f'
          AND con.conname <> keep_name
          AND pg_get_constraintdef(con.oid) ILIKE '%vehicle_type_id%'
          AND pg_get_constraintdef(con.oid) ILIKE '%dim_vehicle_type%'
    LOOP
        EXECUTE format('ALTER TABLE tbl_trans_object DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

-- 2) Add surrogate PK column id (skip if already primary key).
ALTER TABLE tbl_trans_object
    ADD COLUMN IF NOT EXISTS id UUID;

UPDATE tbl_trans_object
SET id = gen_random_uuid()
WHERE id IS NULL;

ALTER TABLE tbl_trans_object
    ALTER COLUMN id SET DEFAULT gen_random_uuid();

ALTER TABLE tbl_trans_object
    ALTER COLUMN id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.tbl_trans_object'::regclass
          AND contype = 'p'
          AND pg_get_constraintdef(oid) LIKE '%(id)%'
    ) THEN
        ALTER TABLE tbl_trans_object DROP CONSTRAINT IF EXISTS tbl_trans_object_pkey;
        ALTER TABLE tbl_trans_object ADD CONSTRAINT tbl_trans_object_pkey PRIMARY KEY (id);
    END IF;
END $$;

-- 3) job_txn_id links to tbl_job_trans (non-PK FK).
ALTER TABLE tbl_trans_object
    DROP CONSTRAINT IF EXISTS fk_tbl_trans_object_job_trans_id;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_tbl_trans_object_job_txn_id'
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

-- 4) Drop duplicate job_txn_id FKs (keep fk_tbl_trans_object_job_txn_id).
DO $$
DECLARE
    r RECORD;
    keep_name text := 'fk_tbl_trans_object_job_txn_id';
BEGIN
    FOR r IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE nsp.nspname = 'public'
          AND rel.relname = 'tbl_trans_object'
          AND con.contype = 'f'
          AND con.conname <> keep_name
          AND pg_get_constraintdef(con.oid) ILIKE '%job_txn_id%'
          AND pg_get_constraintdef(con.oid) ILIKE '%tbl_job_trans%'
    LOOP
        EXECUTE format('ALTER TABLE tbl_trans_object DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;
