/**
 * All Flow Export: TMC stays the uploaded CSV ZIP. ATR downloads ALG-style
 * workbooks named with the Location ID the user saved.
 * Volume study → Volume template only. Class study → Volume and Class templates.
 */

import { atrClassKeysForFiles } from "./atrClassGroups.js";

export const ATR_EXPORT_LABELS = { volume: "Volume", class: "Class" };

/** ALG report kinds this ATR study can export. */
export function atrExportKinds(atrFiles) {
  const classStudy = atrClassKeysForFiles(atrFiles).length > 0;
  return classStudy ? ["volume", "class"] : ["volume"];
}

function hasFiles(files) {
  return Array.isArray(files) && files.length > 0;
}

/**
 * Sources the Export menu can offer. ATR study lists ATR first; TMC study lists TMC first.
 * Overlay of the other study adds the second choice.
 */
export function allFlowExportSources({ atrStudy = false, tmcFiles, atrFiles } = {}) {
  const atr = hasFiles(atrFiles);
  const tmc = hasFiles(tmcFiles);
  if (atrStudy) {
    return [...(atr ? ["atr"] : []), ...(tmc ? ["tmc"] : [])];
  }
  return [...(tmc ? ["tmc"] : []), ...(atr ? ["atr"] : [])];
}

/** Location ID written on the ALG report (001), not only the ATR pin code (a001). */
export function atrExportLocationId(file) {
  const stored = String(file?.location_id || "").trim();
  if (stored) return stored;
  const loc = String(file?.loc_index || "").trim();
  const prefixed = loc.match(/^a0*(\d+)$/i);
  if (prefixed) return prefixed[1].padStart(3, "0");
  return loc;
}

/** One export target per location, on any loc set. */
export function atrExportTargets(files, projectId) {
  const pid = String(projectId || "").trim();
  const seen = new Set();
  const out = [];
  for (const file of Array.isArray(files) ? files : []) {
    const locationId = atrExportLocationId(file);
    if (!locationId || seen.has(locationId.toLowerCase())) continue;
    seen.add(locationId.toLowerCase());
    out.push({
      projectId: pid,
      locationId,
      runTransId: file?.trans_id || null,
    });
  }
  return out;
}
