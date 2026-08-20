/**
 * Split a stacked heatmap column label into day + date lines (DEV-215 overlap fix).
 * @param {string} label e.g. "Mon 12/4" or "Wed 03/15/2024"
 * @returns {{ primary: string; secondary: string } | null}
 */
export function splitStackedHeatmapColumnLabel(label) {
  const parts = String(label || "").split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { primary: parts[0], secondary: parts.slice(1).join(" ") };
}

/**
 * Split an FHWA class column label into prefix + class number lines.
 * @param {string} label e.g. "FHWA2"
 * @returns {{ prefix: string; number: number } | null}
 */
export function splitFhwaClassHeatmapLabel(label) {
  const num = parseInt(String(label || "").replace(/^FHWA/i, ""), 10);
  if (!Number.isFinite(num)) return null;
  return { prefix: "FHWA", number: num };
}
