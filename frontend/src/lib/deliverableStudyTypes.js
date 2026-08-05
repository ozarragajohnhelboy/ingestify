/**
 * Study types from Sample Deliverable Files — each maps to a backend parser.
 * Same parser = one catalog row (legacy ids alias). Class PRN / Volume PRN and
 * ADT Speed / ADT Volume stay split for picker UX even though they share a parser.
 * @typedef {{ id: string, region: string, client: string, study: string, subStudy?: string, delivTypeName: string, parserId: string, storeAsAsset?: boolean }} DeliverableStudyType
 */

/** @type {DeliverableStudyType[]} */
export const DELIVERABLE_STUDY_TYPES = [
  // —— Unique parsers (CoD / NYCDOT / Louisiana / Oregon / Ohio / NYS Specials) ——
  { id: "nyc-cod-drone", region: "NYC", client: "CoD", study: "Drone", delivTypeName: "Drone", parserId: "cod_drone_trip_gen" },
  { id: "nyc-cod-gap-study", region: "NYC", client: "CoD", study: "Gap Study", subStudy: "Gap Study", delivTypeName: "Gap Studies", parserId: "cod_gap_study" },
  { id: "nyc-cod-peds", region: "NYC", client: "CoD", study: "Peds", subStudy: "Peds", delivTypeName: "Bikes and Peds", parserId: "ms3_ped_crosswalk" },
  { id: "nyc-la-peds-bikes", region: "NYC", client: "Louisiana", study: "Peds Bikes specials", delivTypeName: "Bikes and Peds", parserId: "la_od_peds_bikes" },
  { id: "nyc-nycdot-bikes", region: "NYC", client: "NYCDOT", study: "Bikes", delivTypeName: "Bikes and Peds", parserId: "contract_upload_bikes" },
  { id: "nyc-nycdot-bikes-ebikes", region: "NYC", client: "NYCDOT", study: "Bikes Peds Custom", subStudy: "Bikes Peds Ebikes", delivTypeName: "Bikes and Peds", parserId: "nycdot_bikes_ebikes_grid" },
  { id: "nyc-nycdot-class", region: "NYC", client: "NYCDOT", study: "Class", delivTypeName: "ATR Volume", parserId: "nyc_vehicle_class" },
  { id: "nyc-nycdot-peds", region: "NYC", client: "NYCDOT", study: "Peds", delivTypeName: "Bikes and Peds", parserId: "nycdot_peds_grid" },
  { id: "nyc-nycdot-peds-masterlist", region: "NYC", client: "NYCDOT", study: "Peds Masterlist", delivTypeName: "Bikes and Peds", parserId: "nycdot_peds_masterlist" },
  { id: "nyc-nycdot-tmc", region: "NYC", client: "NYCDOT", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nycdot_tmc_grid" },
  { id: "nyc-nycdot-volume", region: "NYC", client: "NYCDOT", study: "Volume", delivTypeName: "Other Final Deliverable", parserId: "manual_template" },
  { id: "nys-specials-adt-bundle", region: "NYS", client: "Specials", study: "ADT Vol/Class/Speed", delivTypeName: "ATR Volume", parserId: "nds_average_daily" },
  { id: "nys-specials-dutchess", region: "NYS", client: "Specials", study: "Dutchess template", delivTypeName: "ATR Volume", parserId: "nds_class_bin_15min" },
  { id: "nys-specials-parking", region: "NYS", client: "Specials", study: "Parking", delivTypeName: "Parking", parserId: "parking_occupancy_zone" },
  { id: "ohio-may-county", region: "Ohio", client: "May", study: "County volume", delivTypeName: "ATR Volume", parserId: "legacy_parse_adapter" },
  { id: "private-specials-parking", region: "Private", client: "Specials", study: "Parking", subStudy: "OSP", delivTypeName: "Parking", parserId: "parking_osp" },
  { id: "special-parking-study", region: "Special Projects", client: "Parking", study: "Parking study", delivTypeName: "Parking", parserId: "parking_osp_hourly" },

  // —— Merged same-parser families (one row per parser, or Speed/Volume UX split) ——
  // class_channel_wide
  { id: "class-channel", region: "Class Channel", client: "Class Channel", study: "Class", delivTypeName: "ATR Volume", parserId: "class_channel_wide" },
  // atr_volume_channel
  { id: "volume-channel", region: "Volume Channel", client: "Volume Channel", study: "Volume", delivTypeName: "ATR Volume", parserId: "atr_volume_channel" },
  // prn_fixed_width — separate study names so Class/Volume auto-pick cannot cross-accept
  { id: "class-prn", region: "Class PRN", client: "Class PRN", study: "Class PRN", delivTypeName: "PRN", parserId: "prn_fixed_width" },
  { id: "volume-prn", region: "Volume PRN", client: "Volume PRN", study: "Volume PRN", delivTypeName: "PRN", parserId: "prn_fixed_width" },
  // nds_adt_speed (Speed vs Volume picker split)
  { id: "adt-speed", region: "ADT Speed", client: "ADT Speed", study: "Speed", delivTypeName: "ATR Speed", parserId: "nds_adt_speed" },
  { id: "adt-volume", region: "ADT Volume", client: "ADT Volume", study: "Volume", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  // nds_tmc / synchro_tmc / Traffix-via-legacy (Ohio County stays separate above)
  { id: "tmc", region: "TMC", client: "TMC", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "tmc-synchro", region: "Synchro", client: "Synchro", study: "TMC", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "tmc-traffix", region: "Traffix", client: "Traffix", study: "TMC", delivTypeName: "Traffix", parserId: "legacy_parse_adapter" },
  // nds_screenline_bikes_peds
  { id: "peds-bikes-screenline", region: "Peds and Bikes", client: "Screenline", study: "Peds and Bikes", delivTypeName: "Bikes and Peds", parserId: "nds_screenline_bikes_peds" },
  // project_asset — supporting files (aerials, PDFs, unmatched worksheets)
  { id: "project-asset", region: "Supporting file", client: "Supporting file", study: "Supporting file", delivTypeName: "Supporting file", parserId: "project_asset", storeAsAsset: true },
];
/** Old catalog ids → current ids (removed sub-variants / renamed entries). */
const LEGACY_STUDY_TYPE_IDS = {
  // PRN
  "nyc-class-prn": "class-prn",
  "nys-class-prn": "class-prn",
  "nyc-volume-prn": "volume-prn",
  "nys-volume-prn": "volume-prn",
  "nyc-oregon-vol-class": "class-prn",
  "nyc-penndot-class": "class-prn",
  "nys-mainedot-class": "class-prn",
  "nys-penndot-class": "class-prn",
  "nys-penndot-class-bidir": "class-prn",
  "nys-penndot-class-criss": "class-prn",
  "nyc-la-volume-prn": "volume-prn",
  "nyc-penndot-volume": "volume-prn",
  "nys-mainedot-volume": "volume-prn",
  "nys-penndot-volume": "volume-prn",
  "nys-penndot-vol-one-tube": "volume-prn",
  "nys-penndot-vol-one-bound": "volume-prn",
  "nys-penndot-vol-two-tube": "volume-prn",
  // Class / Volume channel
  "nys-regulars-class": "class-channel",
  "private-class": "class-channel",
  "nys-regulars-volume": "volume-channel",
  "private-volume": "volume-channel",
  // ADT speed / volume
  "nyc-cod-speed": "adt-speed",
  "nyc-cod-peds-criteria": "adt-speed",
  "nys-specials-speed-old": "adt-speed",
  "nys-specials-speed-vol-old": "adt-speed",
  "private-speed-adt-speed": "adt-speed",
  "nyc-cod-volume": "adt-volume",
  "nys-specials-class-old": "adt-volume",
  // TMC / Synchro / Traffix
  "nyc-cod-tmc": "tmc",
  "nyc-cod-peds-bikes": "tmc",
  "nyc-oregon-tmc": "tmc",
  "nys-specials-tmc": "tmc",
  "private-tmc": "tmc",
  "private-tmc-fdot-sketch": "tmc",
  "private-speed-tmc": "tmc",
  "private-nrt-ewns-labella": "tmc",
  "private-nrt-kimley-horn": "tmc",
  "private-nrt-kloa-peak": "tmc",
  "private-nrt-matric-dallas": "tmc",
  "private-nrt-north-cal": "tmc",
  "private-nrt-ntwd-tmc": "tmc",
  "private-nrt-nv5-hourly": "tmc",
  "private-nrt-hourly-total-tab": "tmc",
  "nys-specials-tmc-synchro": "tmc-synchro",
  "private-tmc-synchro": "tmc-synchro",
  "private-speed-tmc-synchro": "tmc-synchro",
  "private-nrt-ewns-labella-synchro": "tmc-synchro",
  "private-nrt-kloa-peak-synchro": "tmc-synchro",
  "private-nrt-ntwd-synchro": "tmc-synchro",
  "private-nrt-nv5-hourly-synchro": "tmc-synchro",
  "private-nrt-pape-dawson": "tmc-synchro",
  "nys-specials-tmc-traffix": "tmc-traffix",
  "private-tmc-traffix": "tmc-traffix",
  "private-speed-tmc-traffix": "tmc-traffix",
  "private-nrt-ewns-labella-traffix": "tmc-traffix",
  "private-nrt-kloa-peak-traffix": "tmc-traffix",
  "private-nrt-ntwd-traffix": "tmc-traffix",
  "private-nrt-nv5-hourly-traffix": "tmc-traffix",
  // Screenline / peds-bikes
  "nys-specials-peds-bikes": "peds-bikes-screenline",
  "nys-specials-screenline": "peds-bikes-screenline",
  "private-specials-screenline": "peds-bikes-screenline",
  // Bikes (custom template same parser)
  "nyc-nycdot-bikes-peds": "nyc-nycdot-bikes",
  // Parking hourly
  "private-specials-parking-hourly": "special-parking-study",
  // Supporting files (formerly Project Asset)
  "nyc-cod-safe-gap": "project-asset",
  "nyc-cod-peds-exposure": "project-asset",
  "nys-specials-aerials": "project-asset",
  "private-nrt-ntwd-pdf": "project-asset",
};

const _byId = new Map(DELIVERABLE_STUDY_TYPES.map((row) => [row.id, row]));
for (const [legacyId, currentId] of Object.entries(LEGACY_STUDY_TYPE_IDS)) {
  const row = _byId.get(currentId);
  if (row && !_byId.has(legacyId)) {
    _byId.set(legacyId, row);
  }
}

/** @param {DeliverableStudyType} row */
export function getStudyTypeTopFolder(row) {
  if (row.region === "Private") return "Private";
  if (row.region === "Special Projects") return "Special Projects";
  return "Contracts";
}

/** @param {string | null | undefined} id */
export function getDeliverableStudyType(id) {
  return _byId.get(String(id || "").trim()) || null;
}

/**
 * Normalize a selection value to a study group name.
 * Accepts study names ("TMC") or legacy catalog ids ("private-tmc").
 */
export function resolveStudyGroupName(studyTypeId) {
  const key = String(studyTypeId || "").trim();
  if (!key) return "";
  // Legacy UI label → current study name
  if (key.toLowerCase() === "project asset") return "Supporting file";
  if (DELIVERABLE_STUDY_TYPES.some((row) => row.study === key)) return key;
  const row = getDeliverableStudyType(key);
  return row?.study || "";
}

/** Catalog rows that share a study name (parser auto-pick group). */
export function catalogRowsForStudy(studyName) {
  const key = resolveStudyGroupName(studyName);
  if (!key) return [];
  return DELIVERABLE_STUDY_TYPES.filter((row) => row.study === key);
}

/** Unique parser ids for a study group (for detect hints). */
export function parserIdsForStudy(studyName) {
  const ids = [];
  const seen = new Set();
  for (const row of catalogRowsForStudy(studyName)) {
    const parserId = String(row.parserId || "").trim();
    if (!parserId || seen.has(parserId)) continue;
    seen.add(parserId);
    ids.push(parserId);
  }
  return ids;
}

/** True when the study group stores files as supporting files (no count extraction). */
export function studyGroupStoresAsAsset(studyName) {
  return catalogRowsForStudy(studyName).some(
    (row) => row.storeAsAsset || row.parserId === "project_asset"
  );
}

/**
 * Flat list of selectable study types (no region / project-type cascader).
 * @returns {{ study: string, options: DeliverableStudyType[], parserIds: string[] }[]}
 */
export function allStudyTypeGroups() {
  const byStudy = new Map();
  for (const row of DELIVERABLE_STUDY_TYPES) {
    if (!byStudy.has(row.study)) byStudy.set(row.study, []);
    byStudy.get(row.study).push(row);
  }
  return [...byStudy.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([study, options]) => ({
      study,
      options,
      parserIds: parserIdsForStudy(study),
    }));
}

/** Closed picker / breadcrumb label — study name only. */
export function deliverableStudyTypeCascaderLabel(studyTypeId) {
  return resolveStudyGroupName(studyTypeId) || String(studyTypeId || "").trim();
}

/** @deprecated Prefer allStudyTypeGroups — project-type folders no longer drive selection. */
export const STUDY_TYPE_TOP_FOLDERS = ["Contracts", "Private", "Special Projects"];
/** @deprecated */
export const PROJECT_TYPES = STUDY_TYPE_TOP_FOLDERS;

/** @deprecated */
export function getStudyTypeSubfolder(row) {
  if (getStudyTypeTopFolder(row) === "Contracts") return row.region;
  return row.client;
}

/** @deprecated */
export function studyTypeTopFolderForId(studyTypeId) {
  const row = getDeliverableStudyType(studyTypeId);
  if (row) return getStudyTypeTopFolder(row);
  const group = catalogRowsForStudy(studyTypeId);
  return group[0] ? getStudyTypeTopFolder(group[0]) : "";
}

/** @deprecated */
export function deliverableStudyTypeGroupsForTopFolder(topFolder) {
  const key = String(topFolder || "").trim();
  if (!STUDY_TYPE_TOP_FOLDERS.includes(key)) return [];
  const bySubfolder = new Map();
  for (const row of DELIVERABLE_STUDY_TYPES) {
    if (getStudyTypeTopFolder(row) !== key) continue;
    const sub = getStudyTypeSubfolder(row);
    if (!bySubfolder.has(sub)) bySubfolder.set(sub, []);
    bySubfolder.get(sub).push(row);
  }
  return [...bySubfolder.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, options]) => ({ label, options }));
}

/** @deprecated */
export function deliverableStudyTypeGroups() {
  return STUDY_TYPE_TOP_FOLDERS.flatMap((top) =>
    deliverableStudyTypeGroupsForTopFolder(top).map((group) => ({
      label: `${top} › ${group.label}`,
      options: group.options,
    }))
  );
}

export function deliverableStudyTypeLabel(row) {
  if (!row) return "";
  return row.subStudy ? `${row.study} · ${row.subStudy}` : row.study;
}

export function deliverableStudyTypeOptionLabel(row) {
  if (!row) return "";
  return deliverableStudyTypeLabel(row);
}

export function deliverableStudyTypeDelivTypeName(studyTypeId) {
  const rows = catalogRowsForStudy(studyTypeId);
  if (rows.length === 1) return rows[0].delivTypeName || "";
  const row = getDeliverableStudyType(studyTypeId);
  return row?.delivTypeName || "";
}

export function deliverableStudyTypesForProjectType(projectType) {
  const key = String(projectType || "").trim();
  if (!STUDY_TYPE_TOP_FOLDERS.includes(key)) return [];
  return DELIVERABLE_STUDY_TYPES.filter((row) => getStudyTypeTopFolder(row) === key);
}

export function studyTypesForProjectType(projectType) {
  const byStudy = new Map();
  for (const row of deliverableStudyTypesForProjectType(projectType)) {
    if (!byStudy.has(row.study)) byStudy.set(row.study, []);
    byStudy.get(row.study).push(row);
  }
  return [...byStudy.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([study, options]) => ({ study, options }));
}

export function deliverableStudyTypesForProjectStudy(projectType, study) {
  const studyKey = String(study || "").trim();
  return deliverableStudyTypesForProjectType(projectType).filter((row) => row.study === studyKey);
}

export function regionsForProjectStudy(projectType, study) {
  const rows = deliverableStudyTypesForProjectStudy(projectType, study);
  return [...new Set(rows.map((row) => row.region))].sort((a, b) => a.localeCompare(b));
}

export function deliverableStudyTypeLeafLabel(row) {
  if (!row) return "";
  return row.study;
}

export function regionGroupsForProjectStudy(projectType, study) {
  const rows = deliverableStudyTypesForProjectStudy(projectType, study);
  const byRegion = new Map();
  for (const row of rows) {
    if (!byRegion.has(row.region)) byRegion.set(row.region, []);
    byRegion.get(row.region).push(row);
  }
  return [...byRegion.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([region, options]) => ({ region, options }));
}

/** Best catalog row within a study group for a successful detect result. */
export function resolveCatalogRowForDetect(studyName, detectRow) {
  const rows = catalogRowsForStudy(studyName);
  if (!rows.length) return null;
  const extractorId = String(detectRow?.extractor_id || "").trim();
  if (extractorId) {
    const exact = rows.find((row) => row.parserId === extractorId);
    if (exact) return exact;
  }
  return rows[0] || null;
}
