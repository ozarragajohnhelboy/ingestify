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
  { id: "metrocount", label: "Metrocount TXT Upload", short: "Metrocount TXT", subtitle: "" },
];
