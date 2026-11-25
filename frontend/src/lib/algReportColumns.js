export const ALG_REPORT_COLUMN_GROUPS = [
  { id: "algorithm", label: "Algorithm Counts" },
  { id: "manual", label: "Manual Counts" },
  { id: "difference", label: "Difference" },
  { id: "percentage", label: "Percentage" },
];

/** Display-only filters. Missing settings show every available column. */
export function algVisibleColumnKeys(filters, groupId, keys) {
  const filter = filters[groupId] || {};
  if (filter.visible === false) return [];
  if (Array.isArray(filter.hiddenKeys)) {
    return keys.filter((key) => !filter.hiddenKeys.includes(key));
  }
  const from = keys.indexOf(filter.from);
  const to = keys.indexOf(filter.to);
  // A direction change must not leave stale selections hiding the new directions.
  const start = from < 0 ? 0 : from;
  const end = to < 0 ? keys.length - 1 : to;
  return keys.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/**
 * The filters in effect while a class edit is being previewed: only Algorithm Counts shows until the
 * user turns another group on. That choice is kept in `editVisible`, apart from the normal `visible`,
 * so ending the edit restores the columns shown before it. The FHWA ranges are shared.
 */
export function algEditingColumnFilters(filters) {
  return Object.fromEntries(ALG_REPORT_COLUMN_GROUPS.map(({ id }) => [
    id, { ...filters[id], visible: filters[id]?.editVisible ?? id === "algorithm" },
  ]));
}

export function algColumnRange(filters, groupId, keys, edge, value) {
  const current = filters[groupId] || {};
  const from = keys.includes(current.from) ? current.from : keys[0];
  const to = keys.includes(current.to) ? current.to : keys[keys.length - 1];
  const next = { ...current, from, to, [edge]: value };
  if (keys.indexOf(next.from) > keys.indexOf(next.to)) {
    next[edge === "from" ? "to" : "from"] = value;
  }
  return { ...filters, [groupId]: next };
}

export function algToggleColumnKey(filters, groupId, key) {
  const current = filters[groupId] || {};
  const hiddenKeys = new Set(current.hiddenKeys || []);
  if (hiddenKeys.has(key)) hiddenKeys.delete(key);
  else hiddenKeys.add(key);
  return { ...filters, [groupId]: { ...current, hiddenKeys: [...hiddenKeys] } };
}
