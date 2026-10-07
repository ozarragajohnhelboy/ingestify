/**
 * Map deliverable explorer files → MetroCount-style analytics file rows (McAnalytics).
 * Uses interval count facts only (volume / class). Speed-only rows are omitted here.
 */

import { hasTrjSpeedValue } from "./analyticsDateFilter.js";

function rowIsMcPlottable(row) {
  if (!row?.interval_start) return false;
  if (row.count_value != null && row.speed == null) return true;
  const types = row.types ?? (row.type_code ? [row.type_code] : []);
  if (Array.isArray(types) && types.length && row.count_value != null) return true;
  return false;
}

function expandByWorksheet(file) {
  const allRows = Array.isArray(file.rows) ? file.rows : [];
  const worksheets = Array.isArray(file.worksheets) && file.worksheets.length
    ? file.worksheets
    : [""];

  if (worksheets.length <= 1) {
    return [{ ...file, rows: allRows }];
  }

  return worksheets.map((ws) => {
    const wsKey = String(ws || "").trim();
    const rows = allRows.filter((row) => String(row.worksheet || "").trim() === wsKey);
    const suffix = wsKey || "(default)";
    return {
      ...file,
      rows,
      file_name: `${file.file_name || "Deliverable"} — ${suffix}`,
    };
  });
}

/**
 * @param {Array<{
 *   trans_id?: string,
 *   file_name?: string,
 *   created_at?: string,
 *   kind?: string,
 *   loc_index?: string,
 *   rows?: Array<Record<string, unknown>>,
 *   worksheets?: string[],
 * }>} files
 * @param {{ projectId?: string, locationId?: string }} scope
 */
export function buildDeliverableMcAnalyticsRows(files, scope = {}) {
  const projectId = String(scope.projectId || "").trim();
  const locationId = String(scope.locationId || "").trim();
  const out = [];

  for (const file of files || []) {
    for (const slice of expandByWorksheet(file)) {
      const plottable = (slice.rows || []).filter(rowIsMcPlottable).map((row) => {
        const types = Array.isArray(row.types) && row.types.length
          ? row.types
          : row.type_code
            ? [String(row.type_code)]
            : [];
        return {
          ...row,
          types,
          count_value: row.count_value,
          movement: row.movement,
          interval_start: row.interval_start,
        };
      });
      if (!plottable.length) continue;

      const kindRaw = String(slice.kind || file.kind || "").toLowerCase();
      const hasClass = plottable.some((row) => {
        const types = row.types ?? [];
        return types.length > 0 || row.type_code;
      });
      const kind = kindRaw === "class" || hasClass ? "CLASS" : "VOLUME";
      const transId = String(slice.trans_id || file.trans_id || "");
      const index = out.length;

      out.push({
        id: `dlv-${transId || index}-${index}`,
        transId,
        fileName: slice.file_name || file.file_name || `Deliverable file ${index + 1}`,
        createdAt: slice.created_at || file.created_at,
        kind,
        projectId,
        projectCode: projectId,
        project_id: projectId,
        locIndex: String(slice.loc_index || file.loc_index || locationId).trim(),
        loc_index: String(slice.loc_index || file.loc_index || locationId).trim(),
        location_id: String(slice.loc_index || file.loc_index || locationId).trim(),
        rows: plottable.map((row) => ({
          ...row,
          __sourceTransId: transId,
          __uploadCreatedAt: slice.created_at || file.created_at,
          __sourceFileName: slice.file_name || file.file_name || "",
        })),
      });
    }
  }

  return out;
}

function rowIsSpeedPlottable(row) {
  if (!row?.interval_start) return false;
  return hasTrjSpeedValue(row.speed);
}

function mapDeliverableRowToTrj(row) {
  const speed = Number(row.speed);
  if (!Number.isFinite(speed)) return null;
  const countRaw = row.count_value;
  const count =
    countRaw != null && countRaw !== "" && Number.isFinite(Number(countRaw))
      ? Number(countRaw)
      : 1;
  if (count <= 0) return null;

  const types = Array.isArray(row.types) && row.types.length
    ? row.types
    : row.type_code
      ? [String(row.type_code)]
      : [];

  return {
    interval_start: row.interval_start,
    movement: row.movement ?? null,
    lane: row.lane ?? null,
    direction: row.direction ?? null,
    count_value: count,
    speed_value: speed,
    types,
    class_type: types[0] ?? null,
  };
}

/**
 * Map deliverable speed facts → TRJ analytics row shape (speed_value × count_value).
 * @param {Parameters<typeof buildDeliverableMcAnalyticsRows>[0]} files
 * @param {{ projectId?: string, locationId?: string }} scope
 */
export function buildDeliverableTrjAnalyticsRows(files, scope = {}) {
  const projectId = String(scope.projectId || "").trim();
  const locationId = String(scope.locationId || "").trim();
  const out = [];

  for (const file of files || []) {
    for (const slice of expandByWorksheet(file)) {
      const plottable = (slice.rows || [])
        .map(mapDeliverableRowToTrj)
        .filter(Boolean);
      if (!plottable.length) continue;

      const transId = String(slice.trans_id || file.trans_id || "");
      const index = out.length;

      out.push({
        id: `dlv-spd-${transId || index}-${index}`,
        fileName: slice.file_name || file.file_name || `Deliverable file ${index + 1}`,
        kind: "volume",
        projectId,
        project_id: projectId,
        locIndex: String(slice.loc_index || file.loc_index || locationId).trim(),
        location_id: String(slice.loc_index || file.loc_index || locationId).trim(),
        run_trans_id: transId,
        source_trans_id: transId,
        rows: plottable,
      });
    }
  }

  return out;
}

/** True when any deliverable fact row includes speed (for TRJ-style charts). */
export function deliverableHasSpeedFacts(files) {
  for (const file of files || []) {
    for (const row of file.rows || []) {
      if (rowIsSpeedPlottable(row)) return true;
    }
  }
  return false;
}
