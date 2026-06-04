/**
 * Hardcoded feature flags (flip to true when ready to release).
 * BT upload UAT: upload-only — DB Check and Data Visual off.
 */
export const BT_DB_CHECK_ENABLED = true;
export const BT_DATA_VISUAL_ENABLED = false;

/**
 * Limited GCS write access (Contributor / no overwrite-delete on live bucket):
 * - Re-upload: UI shows overwrite; GCS file unchanged; DB plots from local file.
 * - Remove orphans: UI shows remove; GCS file unchanged; DB plot rows deleted for CSVs.
 */
export const BT_SKIP_GCS_OVERWRITE = true;

/** TRJ Analytics */
export const TRJ_ANALYTICS_ENABLED = false;

/** Metrocount Analytics */
export const METROCOUNT_ANALYTICS_ENABLED = false;

/** Post-upload minimal UI (hide Upload, show side tabs) — only when a BT post-upload feature is on. */
export const BT_POST_UPLOAD_MINIMAL_UI_ENABLED =
  BT_DB_CHECK_ENABLED || BT_DATA_VISUAL_ENABLED;
