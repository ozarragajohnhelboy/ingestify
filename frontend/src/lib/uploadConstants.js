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
  { id: "bt", label: "BT Upload", short: "BT", subtitle: "" },
  { id: "trj", label: "TRJ Upload", short: "TRJ", subtitle: "" },
  { id: "metrocount", label: "Tube count .txt /.prn Upload", short: "PRN / TXT", subtitle: "" },
  { id: "deliverable", label: "Final Deliverable Upload", short: "Deliverable", subtitle: "" },
  { id: "analytics", label: "Data Analytics Explorer", short: "Data Analytics", subtitle: "" },
];

/** dim_proj.project_code placeholder when MetroCount upload has loc_index only (no project ID). */
export const METROCOUNT_NO_PROJECT_ID = "NO_PROJ_ID";

/** Resolve API project_ref from a bucket's Project ID field. */
export function resolveMetrocountProjectRef(projectId, projectIdNotApplicable = false) {
  if (projectIdNotApplicable) return METROCOUNT_NO_PROJECT_ID;
  const text = String(projectId || "").trim();
  return text || METROCOUNT_NO_PROJECT_ID;
}

/** Scope key for existing-file checks: same filename under different projects are distinct. */
export function metrocountUploadScopeKey(projectRef, fileName) {
  const project = String(projectRef || "").trim() || METROCOUNT_NO_PROJECT_ID;
  const name = String(fileName || "").trim().toLowerCase();
  return name ? `${project}:${name}` : "";
}

/** Scope key for unchanged content within a project (hash duplicate under a different filename). */
export function metrocountUploadContentScopeKey(projectRef, contentHash) {
  const project = String(projectRef || "").trim() || METROCOUNT_NO_PROJECT_ID;
  const hash = String(contentHash || "").trim().toLowerCase();
  return hash ? `${project}:hash:${hash}` : "";
}

export function isMetrocountLocationOnlyGroup(projectId, projectIdNotApplicable = false) {
  return Boolean(projectIdNotApplicable) || !String(projectId || "").trim();
}

export function metrocountProjectDisplayLabel(projectId, projectIdNotApplicable = false) {
  return isMetrocountLocationOnlyGroup(projectId, projectIdNotApplicable)
    ? "Location only"
    : String(projectId || "").trim();
}
