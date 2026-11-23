/** Status copy when Map View has one pin selected and Iterate is not active yet. */
export const MAP_ITERATE_NEED_MORE_PINS = "Click one or more other pins to iterate.";

/**
 * Map View status lines for Iterate.
 * One selected pin is not enough to iterate, so tell the user to pick more.
 * Two or more pins keep the existing location-compare notes.
 */
export function mapIterateStatusLines({ viewMode, selectedCount, iteratePairs } = {}) {
  if (viewMode !== "map") return [];
  if (selectedCount === 1) return [MAP_ITERATE_NEED_MORE_PINS];
  const lines = [];
  const seen = new Set();
  for (const chain of iteratePairs || []) {
    for (const text of chain.locationNotices || []) {
      if (!text || seen.has(text)) continue;
      seen.add(text);
      lines.push(text);
    }
  }
  return lines;
}
