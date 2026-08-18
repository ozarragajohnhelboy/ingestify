/** Default matches backend settings.plot_bulk_max_items. */
export const DEFAULT_PLOT_BULK_MAX_ITEMS = 100;

/**
 * Split plot items into batches for /upload/plot/bulk (BT post-upload DB plot).
 * @param {object[]} items
 * @param {number} [chunkSize]
 * @returns {object[][]}
 */
export function chunkPlotItems(items, chunkSize = DEFAULT_PLOT_BULK_MAX_ITEMS) {
  const size = Math.max(1, Math.floor(Number(chunkSize) || DEFAULT_PLOT_BULK_MAX_ITEMS));
  if (!Array.isArray(items) || items.length === 0) return [];
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
