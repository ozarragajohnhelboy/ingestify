/**
 * Study types from Sample Deliverable Files — each maps to a backend parser.
 * @typedef {{ id: string, region: string, client: string, study: string, subStudy?: string, delivTypeName: string, parserId: string }} DeliverableStudyType
 */

/** @type {DeliverableStudyType[]} */
export const DELIVERABLE_STUDY_TYPES = [
  // NYC · CoD
  { id: "nyc-cod-drone", region: "NYC", client: "CoD", study: "Drone", delivTypeName: "Drone", parserId: "cod_drone_trip_gen" },
  { id: "nyc-cod-gap-study", region: "NYC", client: "CoD", study: "Gap Study", subStudy: "Gap Study", delivTypeName: "Gap Studies", parserId: "cod_gap_study" },
  { id: "nyc-cod-safe-gap", region: "NYC", client: "CoD", study: "Gap Study", subStudy: "Safe Gap Computation", delivTypeName: "Gap Studies", parserId: "cod_gap_study" },
  { id: "nyc-cod-peds", region: "NYC", client: "CoD", study: "Peds", subStudy: "Peds", delivTypeName: "Bikes and Peds", parserId: "ms3_ped_crosswalk" },
  { id: "nyc-cod-peds-exposure", region: "NYC", client: "CoD", study: "Peds", subStudy: "Exposure Index", delivTypeName: "Other Final Deliverable", parserId: "legacy_parse_adapter" },
  { id: "nyc-cod-peds-criteria", region: "NYC", client: "CoD", study: "Peds", subStudy: "Additional Criteria", delivTypeName: "ATR Speed", parserId: "nds_adt_speed" },
  { id: "nyc-cod-peds-bikes", region: "NYC", client: "CoD", study: "Peds and Bikes", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "nyc-cod-speed", region: "NYC", client: "CoD", study: "Speed", delivTypeName: "ATR Speed", parserId: "nds_adt_speed" },
  { id: "nyc-cod-tmc", region: "NYC", client: "CoD", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "nyc-cod-volume", region: "NYC", client: "CoD", study: "Volume", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  // NYC · Louisiana
  { id: "nyc-la-peds-bikes", region: "NYC", client: "Louisiana", study: "Peds Bikes specials", delivTypeName: "Bikes and Peds", parserId: "la_od_peds_bikes" },
  { id: "nyc-la-volume-prn", region: "NYC", client: "Louisiana", study: "Volume PRN", delivTypeName: "PRN", parserId: "prn_lane_volume" },
  // NYC · NYCDOT
  { id: "nyc-nycdot-bikes", region: "NYC", client: "NYCDOT", study: "Bikes", delivTypeName: "Bikes and Peds", parserId: "contract_upload_bikes" },
  // Custom Bikes/Peds/Ebikes templates are wide Date/Start Time tables (same family as
  // contract_upload_bikes) — not the NYCDOT peds sidewalk presentation grid.
  { id: "nyc-nycdot-bikes-peds", region: "NYC", client: "NYCDOT", study: "Bikes Peds Custom", subStudy: "Bikes Peds", delivTypeName: "Bikes and Peds", parserId: "contract_upload_bikes" },
  { id: "nyc-nycdot-bikes-ebikes", region: "NYC", client: "NYCDOT", study: "Bikes Peds Custom", subStudy: "Bikes Peds Ebikes", delivTypeName: "Bikes and Peds", parserId: "contract_upload_bikes" },
  { id: "nyc-nycdot-class", region: "NYC", client: "NYCDOT", study: "Class", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  { id: "nyc-nycdot-peds", region: "NYC", client: "NYCDOT", study: "Peds", delivTypeName: "Bikes and Peds", parserId: "nycdot_peds_grid" },
  { id: "nyc-nycdot-peds-masterlist", region: "NYC", client: "NYCDOT", study: "Peds Masterlist", delivTypeName: "Turning Movement Count", parserId: "legacy_parse_adapter" },
  { id: "nyc-nycdot-tmc", region: "NYC", client: "NYCDOT", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nycdot_tmc_grid" },
  { id: "nyc-nycdot-volume", region: "NYC", client: "NYCDOT", study: "Volume", delivTypeName: "Other Final Deliverable", parserId: "manual_template" },
  // NYC · Oregon
  { id: "nyc-oregon-tmc", region: "NYC", client: "Oregon", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "nyc-oregon-vol-class", region: "NYC", client: "Oregon", study: "Vol Class", delivTypeName: "PRN", parserId: "prn_class_fhwa13" },
  // NYS · MaineDOT
  { id: "nys-mainedot-class", region: "NYS", client: "MaineDOT", study: "Class", delivTypeName: "PRN", parserId: "prn_class_fhwa13" },
  { id: "nys-mainedot-volume", region: "NYS", client: "MaineDOT", study: "Volume", delivTypeName: "PRN", parserId: "prn_lane_volume" },
  // NYS · PennDOT
  { id: "nys-penndot-class-bidir", region: "NYS", client: "PennDOT", study: "Class", subStudy: "Bidirectional", delivTypeName: "PRN", parserId: "prn_class_fhwa13" },
  { id: "nys-penndot-class-criss", region: "NYS", client: "PennDOT", study: "Class", subStudy: "Criss cross", delivTypeName: "PRN", parserId: "prn_class_fhwa13" },
  { id: "nys-penndot-vol-one-tube", region: "NYS", client: "PennDOT", study: "Volume", subStudy: "One Tube", delivTypeName: "PRN", parserId: "prn_lane_volume" },
  { id: "nys-penndot-vol-one-bound", region: "NYS", client: "PennDOT", study: "Volume", subStudy: "One Tube Per Bound", delivTypeName: "PRN", parserId: "prn_lane_volume" },
  { id: "nys-penndot-vol-two-tube", region: "NYS", client: "PennDOT", study: "Volume", subStudy: "Two Tube", delivTypeName: "PRN", parserId: "prn_lane_volume" },
  // NYS · Regulars
  { id: "nys-regulars-class", region: "NYS", client: "Regulars", study: "Class", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  { id: "nys-regulars-volume", region: "NYS", client: "Regulars", study: "Volume", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  // NYS · Specials
  { id: "nys-specials-aerials", region: "NYS", client: "Specials", study: "Aerials", delivTypeName: "Other Final Deliverable", parserId: "legacy_parse_adapter" },
  { id: "nys-specials-adt-bundle", region: "NYS", client: "Specials", study: "ADT Vol/Class/Speed", delivTypeName: "ATR Volume", parserId: "nds_average_daily" },
  { id: "nys-specials-class-old", region: "NYS", client: "Specials", study: "Class & Speed Old", subStudy: "Class", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  { id: "nys-specials-speed-old", region: "NYS", client: "Specials", study: "Class & Speed Old", subStudy: "Speed", delivTypeName: "ATR Speed", parserId: "atr_speed" },
  { id: "nys-specials-dutchess", region: "NYS", client: "Specials", study: "Dutchess template", delivTypeName: "ATR Volume", parserId: "nds_class_bin_15min" },
  { id: "nys-specials-parking", region: "NYS", client: "Specials", study: "Parking", delivTypeName: "Parking", parserId: "parking_osp" },
  { id: "nys-specials-peds-bikes", region: "NYS", client: "Specials", study: "Peds and Bikes", delivTypeName: "Bikes and Peds", parserId: "nds_screenline_bikes_peds" },
  { id: "nys-specials-screenline", region: "NYS", client: "Specials", study: "Screenline", delivTypeName: "Bikes and Peds", parserId: "nds_screenline_bikes_peds" },
  { id: "nys-specials-speed-vol-old", region: "NYS", client: "Specials", study: "Speed Old", delivTypeName: "ATR Speed", parserId: "atr_speed" },
  { id: "nys-specials-tmc", region: "NYS", client: "Specials", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  // Ohio · May
  { id: "ohio-may-county", region: "Ohio", client: "May", study: "County volume", delivTypeName: "ATR Volume", parserId: "legacy_parse_adapter" },

  // Private · Class / Volume / TMC
  { id: "private-class", region: "Private", client: "Class", study: "Class", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  { id: "private-volume", region: "Private", client: "Volume", study: "Volume", delivTypeName: "ATR Volume", parserId: "nds_adt_speed" },
  { id: "private-tmc", region: "Private", client: "TMC", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-tmc-synchro", region: "Private", client: "TMC", study: "TMC", subStudy: "Synchro CSV", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "private-tmc-traffix", region: "Private", client: "TMC", study: "TMC", subStudy: "Traffix TXT", delivTypeName: "Traffix", parserId: "traffix_tmc" },
  { id: "private-tmc-fdot-sketch", region: "Private", client: "TMC", study: "TMC with sketch FDOT", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  // Private · Speed (New Template)
  { id: "private-speed-adt-speed", region: "Private", client: "Speed New Template", study: "ADT", subStudy: "Speed", delivTypeName: "ATR Speed", parserId: "nds_adt_speed" },
  { id: "private-speed-tmc", region: "Private", client: "Speed New Template", study: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  // Private · Specials
  { id: "private-specials-parking", region: "Private", client: "Specials", study: "Parking", subStudy: "OSP", delivTypeName: "Parking", parserId: "parking_osp" },
  { id: "private-specials-parking-hourly", region: "Private", client: "Specials", study: "Parking", subStudy: "Hourly study", delivTypeName: "Parking", parserId: "parking_osp_hourly" },
  { id: "private-specials-screenline", region: "Private", client: "Specials", study: "Screenline", delivTypeName: "Bikes and Peds", parserId: "nds_screenline_bikes_peds" },
  // Private · Non-regular templates
  { id: "private-nrt-ewns-labella", region: "Private", client: "Non-regular templates", study: "EWNS LaBella", subStudy: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-ewns-labella-synchro", region: "Private", client: "Non-regular templates", study: "EWNS LaBella", subStudy: "Synchro", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "private-nrt-ewns-labella-traffix", region: "Private", client: "Non-regular templates", study: "EWNS LaBella", subStudy: "Traffix", delivTypeName: "Traffix", parserId: "legacy_parse_adapter" },
  { id: "private-nrt-kimley-horn", region: "Private", client: "Non-regular templates", study: "Kimley Horn UTurn First", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-kloa-peak", region: "Private", client: "Non-regular templates", study: "KLOA Global Peak Hours", subStudy: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-kloa-peak-synchro", region: "Private", client: "Non-regular templates", study: "KLOA Global Peak Hours", subStudy: "Synchro", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "private-nrt-kloa-peak-traffix", region: "Private", client: "Non-regular templates", study: "KLOA Global Peak Hours", subStudy: "Traffix", delivTypeName: "Traffix", parserId: "legacy_parse_adapter" },
  { id: "private-nrt-matric-dallas", region: "Private", client: "Non-regular templates", study: "Matric Tab Dallas", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-north-cal", region: "Private", client: "Non-regular templates", study: "North Cal Blue Tabs", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-ntwd-tmc", region: "Private", client: "Non-regular templates", study: "NTWD Pink Template", subStudy: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-ntwd-synchro", region: "Private", client: "Non-regular templates", study: "NTWD Pink Template", subStudy: "Synchro", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "private-nrt-ntwd-traffix", region: "Private", client: "Non-regular templates", study: "NTWD Pink Template", subStudy: "Traffix", delivTypeName: "Traffix", parserId: "traffix_tmc" },
  { id: "private-nrt-nv5-hourly", region: "Private", client: "Non-regular templates", study: "NV5 Hourly Tab", subStudy: "TMC", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },
  { id: "private-nrt-nv5-hourly-synchro", region: "Private", client: "Non-regular templates", study: "NV5 Hourly Tab", subStudy: "Synchro", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "private-nrt-nv5-hourly-traffix", region: "Private", client: "Non-regular templates", study: "NV5 Hourly Tab", subStudy: "Traffix", delivTypeName: "Traffix", parserId: "legacy_parse_adapter" },
  { id: "private-nrt-pape-dawson", region: "Private", client: "Non-regular templates", study: "Pape Dawson TMC", subStudy: "Synchro", delivTypeName: "Synchro", parserId: "synchro_tmc" },
  { id: "private-nrt-hourly-total-tab", region: "Private", client: "Non-regular templates", study: "TMC Hourly in Total Tab", delivTypeName: "Turning Movement Count", parserId: "nds_tmc" },

  // Special Projects · Parking
  { id: "special-parking-study", region: "Special Projects", client: "Parking", study: "Parking study", delivTypeName: "Parking", parserId: "parking_osp_hourly" },
];

const _byId = new Map(DELIVERABLE_STUDY_TYPES.map((row) => [row.id, row]));

/** Top-level project types (formerly “sample folders”). */
export const STUDY_TYPE_TOP_FOLDERS = ["Contracts", "Private", "Special Projects"];

/** @deprecated Use STUDY_TYPE_TOP_FOLDERS */
export const PROJECT_TYPES = STUDY_TYPE_TOP_FOLDERS;

/** @param {DeliverableStudyType} row */
export function getStudyTypeTopFolder(row) {
  if (row.region === "Private") return "Private";
  if (row.region === "Special Projects") return "Special Projects";
  return "Contracts";
}

/** Second-level folder under each top folder (matches Sample Deliverable Files layout). */
export function getStudyTypeSubfolder(row) {
  if (getStudyTypeTopFolder(row) === "Contracts") {
    return row.region;
  }
  return row.client;
}

/** @param {string | null | undefined} id */
export function getDeliverableStudyType(id) {
  return _byId.get(String(id || "").trim()) || null;
}

/** Top folder for a selected study type id. */
export function studyTypeTopFolderForId(studyTypeId) {
  const row = getDeliverableStudyType(studyTypeId);
  return row ? getStudyTypeTopFolder(row) : "";
}

/**
 * Study types under one top folder, grouped by subfolder for nested <optgroup>.
 * @param {string} topFolder
 */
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
    .map(([label, options]) => ({
      label,
      options: [...options].sort((a, b) =>
        deliverableStudyTypeOptionLabel(a).localeCompare(deliverableStudyTypeOptionLabel(b))
      ),
    }));
}

/** Grouped for <optgroup>: top folder › subfolder (flat fallback). */
export function deliverableStudyTypeGroups() {
  return STUDY_TYPE_TOP_FOLDERS.flatMap((top) =>
    deliverableStudyTypeGroupsForTopFolder(top).map((group) => ({
      label: `${top} › ${group.label}`,
      options: group.options,
    }))
  );
}

/** Dropdown label: study, or study · sub-study. */
export function deliverableStudyTypeLabel(row) {
  if (!row) return "";
  return row.subStudy ? `${row.study} · ${row.subStudy}` : row.study;
}

/** Option label inside a subfolder group (includes client for Contracts). */
export function deliverableStudyTypeOptionLabel(row) {
  if (!row) return "";
  const studyLabel = deliverableStudyTypeLabel(row);
  if (getStudyTypeTopFolder(row) === "Contracts") {
    return `${row.client} · ${studyLabel}`;
  }
  return studyLabel;
}

/** Expected deliverable type for API / detect match. */
export function deliverableStudyTypeDelivTypeName(studyTypeId) {
  return getDeliverableStudyType(studyTypeId)?.delivTypeName || "";
}

/** Rows under one project type. */
export function deliverableStudyTypesForProjectType(projectType) {
  const key = String(projectType || "").trim();
  if (!STUDY_TYPE_TOP_FOLDERS.includes(key)) return [];
  return DELIVERABLE_STUDY_TYPES.filter((row) => getStudyTypeTopFolder(row) === key);
}

/** Unique study types (L2) for a project type. */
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

/** Rows for project type + study (L2 selection). */
export function deliverableStudyTypesForProjectStudy(projectType, study) {
  const studyKey = String(study || "").trim();
  return deliverableStudyTypesForProjectType(projectType).filter((row) => row.study === studyKey);
}

/** Unique regions available for project type + study (L3 groups). */
export function regionsForProjectStudy(projectType, study) {
  const rows = deliverableStudyTypesForProjectStudy(projectType, study);
  return [...new Set(rows.map((row) => row.region))].sort((a, b) => a.localeCompare(b));
}

/** Leaf label in the region panel (L3). */
export function deliverableStudyTypeLeafLabel(row, peers) {
  if (!row) return "";
  const sameRegion = (peers || []).filter((peer) => peer.region === row.region);
  if (getStudyTypeTopFolder(row) === "Contracts") {
    if (sameRegion.length === 1) return row.region;
    const suffix = row.subStudy ? ` · ${row.subStudy}` : "";
    return `${row.region} · ${row.client}${suffix}`;
  }
  return deliverableStudyTypeOptionLabel(row);
}

/** Region groups for L3: [{ region, options: DeliverableStudyType[] }] */
export function regionGroupsForProjectStudy(projectType, study) {
  const rows = deliverableStudyTypesForProjectStudy(projectType, study);
  const byRegion = new Map();
  for (const row of rows) {
    if (!byRegion.has(row.region)) byRegion.set(row.region, []);
    byRegion.get(row.region).push(row);
  }
  return [...byRegion.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([region, options]) => ({
      region,
      options: [...options].sort((a, b) =>
        deliverableStudyTypeLeafLabel(a, rows).localeCompare(deliverableStudyTypeLeafLabel(b, rows))
      ),
    }));
}

/** Breadcrumb label for the closed cascader trigger. */
export function deliverableStudyTypeCascaderLabel(studyTypeId) {
  const row = getDeliverableStudyType(studyTypeId);
  if (!row) return "";
  const projectType = getStudyTypeTopFolder(row);
  const peers = deliverableStudyTypesForProjectStudy(projectType, row.study);
  const leaf = deliverableStudyTypeLeafLabel(row, peers);
  return `${projectType} › ${row.study} › ${leaf}`;
}
