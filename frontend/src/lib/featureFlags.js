/**
 * Hardcoded feature flags (flip to true when ready to release).
 * BT upload UAT: upload-only — DB Check and Data Visual off.
 */
export const BT_DB_CHECK_ENABLED = true;
export const BT_DATA_VISUAL_ENABLED = true;

/** BT Validation Part 3 — Flow Compare (map + interval comparison). */
export const BT_FLOW_COMPARE_ENABLED = false;

/** BT Data Visual — export originally uploaded CSVs, grouped by vehicle type. */
export const BT_CSV_EXPORT_ENABLED = true;

/**
 * When true, re-uploads append to GCS as base(1).ext, base(2).ext, … (no blob replace).
 */
export const BT_GCS_APPEND_ON_REUPLOAD = true;

/** TRJ Analytics */
export const TRJ_ANALYTICS_ENABLED = true;

/** TRJ result timing breakdown (Elapsed / Read Work / Parse Work / DB Work). */
export const TRJ_INGEST_TIMINGS_ENABLED = false;

/** Metrocount Analytics */
export const METROCOUNT_ANALYTICS_ENABLED = true;
/** Metrocount analytics chart type selector options (false = default chart types only). */
export const MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED = false;

/** Top-level unified DB analytics explorer tab. */
export const DATA_ANALYTICS_EXPLORER_ENABLED = false;

/** Final deliverable upload tab (files only → tbl_deliverable). */
export const DELIVERABLE_UPLOAD_ENABLED = false;

/**
 * MetroCount analytics export formats.
 * - "csvonly": only CSV is selectable in the export tab
 * - "all": CSV + JSON + PDF + DOCX
 */
export const MC_ANALYTICS_EXPORT_FORMATS = "csvonly";

/** Post-upload minimal UI (hide Upload, show side tabs) — only when a BT post-upload feature is on. */
export const BT_POST_UPLOAD_MINIMAL_UI_ENABLED =
  BT_DB_CHECK_ENABLED || BT_DATA_VISUAL_ENABLED;
