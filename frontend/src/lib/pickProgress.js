/** How often a file-read count is painted so a large folder does not freeze the tab. */
export const PICK_PROGRESS_PAINT_EVERY = 25;

/** Rows added per frame when the BT file list is drawn. */
export const FILE_LIST_REVEAL_CHUNK = 40;

export function yieldForPaint() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
      return;
    }
    setTimeout(resolve, 0);
  });
}

/**
 * Counts files as they are read and yields so the processed count can paint.
 * @param {(processed: number) => void} onCount
 */
export function createPickProgressReporter(onCount) {
  let processed = 0;
  return async function onFile() {
    processed += 1;
    if (processed === 1 || processed % PICK_PROGRESS_PAINT_EVERY === 0) {
      onCount(processed);
      await yieldForPaint();
    }
    return processed;
  };
}

/** @param {number} processed */
export function formatFilesProcessedLabel(processed) {
  const n = Math.max(0, Math.floor(Number(processed) || 0));
  if (n <= 0) return "Reading files…";
  const noun = n === 1 ? "file" : "files";
  return `Processing ${n.toLocaleString("en-US")} ${noun}…`;
}

/** @param {number} shown @param {number} total */
export function formatFilesRenderedLabel(shown, total) {
  const done = Math.max(0, Math.floor(Number(shown) || 0));
  const all = Math.max(done, Math.floor(Number(total) || 0));
  return `Rendering ${done.toLocaleString("en-US")} of ${all.toLocaleString("en-US")} files…`;
}
