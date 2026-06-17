-- Run once: python scripts/run_migrate_dim_loc.py (from backend/, with DATABASE_URL or DB_SECRET_NAME)
ALTER TABLE dim_loc ADD COLUMN IF NOT EXISTS payload JSONB;
ALTER TABLE dim_loc ADD COLUMN IF NOT EXISTS loc_index VARCHAR;
CREATE INDEX IF NOT EXISTS idx_dim_loc_loc_index ON dim_loc (loc_index);
CREATE INDEX IF NOT EXISTS idx_dim_loc_payload_location_index ON dim_loc ((payload->>'location_index'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_dim_loc_proj_loc_index_unique
  ON dim_loc (proj_id, loc_index)
  WHERE loc_index IS NOT NULL AND BTRIM(loc_index) <> '';
