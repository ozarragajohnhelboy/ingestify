/**
 * Hardcoded feature flags (flip to true when ready to release).
 * BT upload UAT: upload-only — DB Check and Data Visual off.
 */
export const BT_DB_CHECK_ENABLED = true;
export const BT_DATA_VISUAL_ENABLED = true;

/** BT Validation Part 3 — Flow Compare (map + interval comparison). */
export const BT_FLOW_COMPARE_ENABLED = true;

/**
 * Good / Review on the Iterate panel and the Global View Data tab.
 * When false, those tables drop the Status column, the row tint, the Data
 * tab status badge, the status filter, the "needing review" count in the
 * Global View header, and the review count on the Data tab. Schematic line
 * colors and the percentage colors on the map, Grid View, and Global View stay.
 */
export const BT_FLOW_STATUS_COLUMN_ENABLED = false;

/**
 * All Flow toolbar Grid view (legged schematics). When false, the Grid view
 * button is hidden and the canvas stays on the map.
 */
export const BT_FLOW_GRID_VIEW_ENABLED = false;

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

/**
 * TRJ upload uses the Rust helper by default (backend ships ingest-worker;
 * no .env setup needed). Set false only to force the Python parse path.
 * See backend/rust-ingest/README.md for a simple walkthrough.
 */
export const TRJ_RUST_INGEST_ENABLED = true;

/** @param {boolean} [rustEnabled] */
export function resolveTrjIngestEngine(rustEnabled = TRJ_RUST_INGEST_ENABLED) {
  return rustEnabled ? "rust" : "python";
}

export const TRJ_INGEST_ENGINE = resolveTrjIngestEngine();

/** Metrocount Analytics */
export const METROCOUNT_ANALYTICS_ENABLED = true;
/** Metrocount analytics chart type selector options (false = default chart types only). */
export const MC_ANALYTICS_CHART_TYPE_OPTIONS_ENABLED = false;

/** Final deliverable upload feature (files → dim_job_trans / tbl_deliv_*). */
export const DELIVERABLE_UPLOAD_ENABLED = true;

/**
 * Instant deliverable upload: POST /deliverable/upload/async returns a job id;
 * parsing runs in the background and tbl_deliv_* facts COPY via Rust when available.
 */
export const DELIVERABLE_ASYNC_RUST_UPLOAD_ENABLED = true;

/**
 * When true, deliverable upload auto-detects study type (no manual picker).
 * When false, users must choose a study type per file (current behavior).
 * Auto-detect is fail-soft: timeouts/errors mark the file, never crash the app.
 */
export const DELIVERABLE_AUTODETECT_STUDY_TYPE_ENABLED = true;

/**
 * When true, unmatched deliverables are stored as supporting files (tbl_deliv_assets).
 * When false, uploads without a known parser/extractor are rejected; only worksheet-
 * embedded images from successful primary parses are stored as assets.
 */
export const DELIVERABLE_FALLBACK_AS_SUPPORTING_FILE_ENABLED = false;

/**
 * When true, worksheet-embedded images in deliverable Excel uploads are saved to tbl_deliv_assets.
 * When false, parsing/upload continues without persisting those images.
 */
export const DELIVERABLE_SAVE_WORKSHEET_EMBEDDED_IMAGES_ENABLED = true;

/**
 * Substrings matched case-insensitively against worksheet tab names; if a tab name
 * contains any entry, its embedded images are not saved to tbl_deliv_assets.
 */
export const DELIVERABLE_EMBEDDED_IMAGE_WORKSHEET_BLACKLIST = [
  "Summary",
];

/**
 * Email when an unknown deliverable template is logged on tbl_deliv_job_trans.
 * ENABLED turns notices on or off.
 * PROVIDER chooses the mailbox: "gmail" or "outlook". Only that one is used.
 *
 * Gmail (.env): GMAIL_SMTP_USER, GMAIL_SMTP_APP_PASSWORD, GMAIL_NOTIFY_TO.
 * Outlook (.env): OUTLOOK_SMTP_USER, OUTLOOK_SMTP_PASSWORD, OUTLOOK_NOTIFY_TO.
 * Outlook sends through smtp.office365.com on port 587.
 * A notify list may contain several addresses, separated by commas.
 * It defaults to the sender when left empty. The backend reads both switches
 * from this file.
 */
export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_ENABLED = true;
/** @type {"gmail" | "outlook"} */
export const UNKNOWN_DELIVERABLE_TEMPLATE_EMAIL_PROVIDER = "gmail";

/** Deliverable tab inside Data Analytics Explorer. */
export const DELIVERABLE_ANALYTICS_EXPLORER_ENABLED = false;

/** Unified DB analytics explorer feature. */
export const DATA_ANALYTICS_EXPLORER_ENABLED = true;

/**
 * Left tools sidebar — master switch.
 * When false, the entire sidebar is hidden (per-tab flags are ignored).
 */
export const SIDEBAR_NAV_ENABLED = true;

/**
 * When true, switching sidebar modules keeps each module’s page/state
 * (e.g. return to Raw Files still shows the TRJ/BT form you left).
 * When false, switching clears and resets (previous behavior).
 */
export const SIDEBAR_NAV_RETAIN_PAGE_ENABLED = true;

/**
 * Per-tab switches inside the sidebar.
 * Add a new entry here when introducing another sidebar destination.
 * Feature capability flags (above) still gate the underlying workflows.
 */
export const SIDEBAR_TAB_RAW_FILES_ENABLED = true;
export const SIDEBAR_TAB_DELIVERABLE_ENABLED = DELIVERABLE_UPLOAD_ENABLED;
export const SIDEBAR_TAB_DATA_ANALYTICS_ENABLED = DATA_ANALYTICS_EXPLORER_ENABLED;

/**
 * Sidebar tab registry (order = display order).
 * To add a tab: set a SIDEBAR_TAB_* flag, then append a def here.
 */
export const SIDEBAR_NAV_TAB_DEFS = [
  {
    id: "raw",
    label: "Raw Files",
    title: "Raw Files Upload — local or cloud source routing",
  },
  {
    id: "deliverable",
    label: "Deliverable",
    title: "Final Deliverable — register deliverable files",
  },
  {
    id: "analytics",
    label: "Project Explorer",
    title: "Project Explorer",
  },
];

/** Resolve the live per-tab switch (read at call time, not module init). */
const SIDEBAR_TAB_ENABLED_BY_ID = {
  raw: () => SIDEBAR_TAB_RAW_FILES_ENABLED,
  deliverable: () => SIDEBAR_TAB_DELIVERABLE_ENABLED,
  analytics: () => SIDEBAR_TAB_DATA_ANALYTICS_ENABLED,
};

/** Whether a specific sidebar tab id is available. */
export function isSidebarNavTabEnabled(tabId, navEnabled = SIDEBAR_NAV_ENABLED) {
  if (!navEnabled) return false;
  const resolve = SIDEBAR_TAB_ENABLED_BY_ID[tabId];
  return resolve ? Boolean(resolve()) : false;
}

/** Visible sidebar tabs when the sidebar shell is on. */
export function getEnabledSidebarNavTabs(navEnabled = SIDEBAR_NAV_ENABLED) {
  if (!navEnabled) return [];
  return SIDEBAR_NAV_TAB_DEFS.filter((tab) => isSidebarNavTabEnabled(tab.id, true));
}

/**
 * MetroCount analytics export formats.
 * - "csvonly": only CSV is selectable in the export tab
 * - "all": CSV + JSON + PDF + DOCX
 */
export const MC_ANALYTICS_EXPORT_FORMATS = "csvonly";

/** Post-upload minimal UI (hide Upload, show side tabs) — only when a BT post-upload feature is on. */
export const BT_POST_UPLOAD_MINIMAL_UI_ENABLED = Boolean(
  Number(BT_DB_CHECK_ENABLED) + Number(BT_DATA_VISUAL_ENABLED),
);

/**
 * AuthGate: when true, always show the external partner Sign-in (`tbl_users`)
 * and skip NTLM / staff UI — for local testing of the external login screen.
 * Real internal/external detection still lives on auth-server
 * (`INTERNAL_NETWORKS_CIDRS` in auth-server.js). Leave false in shared envs.
 */
export const AUTH_FORCE_EXTERNAL_UI = false;
