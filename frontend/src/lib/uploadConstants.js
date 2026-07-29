export const MANUAL_COUNT_FOLDERS = [
  "Bikes", "Peds", "Cars", "Trucks", "Buses", "Duals", "TTST",
  "Totals", "RTOR", "C-E-scooter", "C-scooter", "E-scooter", "Scooter", "Golf-cart", "Others",
  ...Array.from({ length: 13 }, (_, i) => `Class ${i + 1}`),
];

export const GENERATED_ROOT_PREFIX = "moved-from-storage";

export const EXCEL_EXTENSIONS = new Set([".xlsx", ".xls", ".xlsm"]);

export const GENERATED_FOLDERS = [
  "Manual-counts",
  ...MANUAL_COUNT_FOLDERS.map((name) => `Manual-counts/${name}`),
  "Supporting-files",
];

export const UPLOAD_TABS = [
  { id: "bt", label: "BT", short: "BT", subtitle: "Configure project and confirm the queued BT files" },
  { id: "trj", label: "TRJ", short: "TRJ", subtitle: "Set project and location for TRJ processing" },
  { id: "metrocount", label: "Tube count .txt /.prn", short: "PRN / TXT", subtitle: "Assign project scope and review queued tube-count files" },
  { id: "deliverable", label: "Final Deliverable", short: "Deliverable", subtitle: "Upload deliverable files" },
  { id: "analytics", label: "Data Analytics Explorer", short: "Data Analytics", subtitle: "Explore uploaded source data" },
];

/** dim_proj.project_code placeholder when upload has no applicable Project ID. */
export const NO_PROJECT_ID = "NO_PROJ_ID";

/** @deprecated Prefer NO_PROJECT_ID — kept for MetroCount call sites. */
export const METROCOUNT_NO_PROJECT_ID = NO_PROJECT_ID;

/**
 * Resolve API/DB project_code from a Project ID field + "not applicable" checkbox.
 * When not applicable (or blank), returns NO_PROJ_ID.
 */
export function resolveProjectRef(projectId, projectIdNotApplicable = false) {
  if (projectIdNotApplicable) return NO_PROJECT_ID;
  const text = String(projectId || "").trim();
  return text || NO_PROJECT_ID;
}

/** Resolve API project_ref from a MetroCount bucket's Project ID field. */
export function resolveMetrocountProjectRef(projectId, projectIdNotApplicable = false) {
  return resolveProjectRef(projectId, projectIdNotApplicable);
}

/** Resolve deliverable upload project_code (same NO_PROJ_ID contract). */
export function resolveDeliverableProjectRef(projectId, projectIdNotApplicable = false) {
  return resolveProjectRef(projectId, projectIdNotApplicable);
}

/** Scope key for existing-file checks: same filename under different projects are distinct. */
export function metrocountUploadScopeKey(projectRef, fileName) {
  const project = String(projectRef || "").trim() || NO_PROJECT_ID;
  const name = String(fileName || "").trim().toLowerCase();
  return name ? `${project}:${name}` : "";
}

/** Scope key for unchanged content within a project (hash duplicate under a different filename). */
export function metrocountUploadContentScopeKey(projectRef, contentHash) {
  const project = String(projectRef || "").trim() || NO_PROJECT_ID;
  const hash = String(contentHash || "").trim().toLowerCase();
  return hash ? `${project}:hash:${hash}` : "";
}

export function isMetrocountLocationOnlyGroup(projectId, projectIdNotApplicable = false) {
  return Boolean(projectIdNotApplicable) || !String(projectId || "").trim();
}

export function metrocountProjectDisplayLabel(projectId, projectIdNotApplicable = false) {
  if (isMetrocountLocationOnlyGroup(projectId, projectIdNotApplicable)) {
    return "Location only";
  }
  return String(projectId).trim();
}
