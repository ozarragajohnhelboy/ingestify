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
];

/** dim_proj.project_code placeholder when MetroCount upload has loc_index only (no project ID). */
export const METROCOUNT_NO_PROJECT_ID = "NO_PROJ_ID";

/** Resolve API project_ref from a bucket's Project ID field (empty → NO_PROJ_ID). */
export function resolveMetrocountProjectRef(projectId) {
  const trimmed = String(projectId || "").trim();
  return trimmed || METROCOUNT_NO_PROJECT_ID;
}

export function isMetrocountLocationOnlyGroup(projectId) {
  return !String(projectId || "").trim();
}

export function metrocountProjectDisplayLabel(projectId) {
  return isMetrocountLocationOnlyGroup(projectId)
    ? "Location only"
    : String(projectId || "").trim();
}
