/**
 * During a CSS pan the overlay pane is translated. Writing left/top then
 * double-offsets pins. After a long drag Maps clears that transform and
 * calls draw() so left/top can rebase — that draw must run.
 */

export function panTransformIsActive(transform) {
  const t = String(transform || "").trim();
  if (!t || t === "none") return false;

  const matrix3d = t.match(/matrix3d\(([^)]+)\)/);
  if (matrix3d) {
    const parts = matrix3d[1].split(",").map((n) => Number.parseFloat(n.trim()));
    return Math.abs(parts[12] || 0) > 0.5 || Math.abs(parts[13] || 0) > 0.5;
  }

  const matrix = t.match(/matrix\(([^)]+)\)/);
  if (matrix) {
    const parts = matrix[1].split(",").map((n) => Number.parseFloat(n.trim()));
    return Math.abs(parts[4] || 0) > 0.5 || Math.abs(parts[5] || 0) > 0.5;
  }

  const translate = t.match(/translate3d\(([^)]+)\)/) || t.match(/translate\(([^)]+)\)/);
  if (translate) {
    const parts = translate[1].split(",").map((n) => Number.parseFloat(n));
    return Math.abs(parts[0] || 0) > 0.5 || Math.abs(parts[1] || 0) > 0.5;
  }

  return true;
}

function nodeHasPanTransform(node, readComputed) {
  if (!node) return false;
  const inline = String(node.style?.transform || "").trim();
  if (panTransformIsActive(inline)) return true;
  const computed = typeof readComputed === "function"
    ? readComputed(node)
    : (typeof getComputedStyle === "function" && node.nodeType === 1
      ? getComputedStyle(node)?.transform
      : "");
  return panTransformIsActive(computed);
}

/** The CSS pan translate often lives on an ancestor of overlayMouseTarget. */
export function overlayPaneHasPanTransform(pane, readComputed) {
  let node = pane;
  for (let hops = 0; node && hops < 8; hops += 1) {
    if (nodeHasPanTransform(node, readComputed)) return true;
    node = node.parentElement;
  }
  return false;
}

/** Pixel position for an overlay container (div-pixel + optional offset). */
export function overlayDivPixelStyle(point, offset) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const x = point.x + (Number(offset?.x) || 0);
  const y = point.y + (Number(offset?.y) || 0);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { left: `${x}px`, top: `${y}px` };
}
