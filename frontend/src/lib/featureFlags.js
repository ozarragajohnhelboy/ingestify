/**
 * Hardcoded feature flags (flip to true when ready to release).
 * BT upload UAT: upload-only — DB Check and Data Visual off.
 */
export const BT_DB_CHECK_ENABLED = true;
export const BT_DATA_VISUAL_ENABLED = true;

/**
 * When true, re-uploads keep the first file in GCS (no blob replace) but still plot to DB
 * from the user's local selection. Use when the service account lacks GCS overwrite permission.
 */
export const BT_SKIP_GCS_OVERWRITE = true;

/**
 * MetroCount-style bulk plot: one async job per batch (COPY insert) instead of per-file /plot calls.
 */
export const BT_BULK_PLOT_ENABLED = true;

/** TRJ Analytics */
export const TRJ_ANALYTICS_ENABLED = false;

/** Metrocount Analytics */
export const METROCOUNT_ANALYTICS_ENABLED =  false;

/**
 * MetroCount analytics export formats.
 * - "csvonly": only CSV is selectable in the export tab
 * - "all": CSV + JSON + PDF + DOCX
 */
export const MC_ANALYTICS_EXPORT_FORMATS = "csvonly";

/** Post-upload minimal UI (hide Upload, show side tabs) — only when a BT post-upload feature is on. */
export const BT_POST_UPLOAD_MINIMAL_UI_ENABLED =
  BT_DB_CHECK_ENABLED || BT_DATA_VISUAL_ENABLED;
