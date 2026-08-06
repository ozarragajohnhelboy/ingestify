/** Deliverable upload extension allowlist (must match backend file_roles.py). */
export const DELIVERABLE_ALLOWED_EXTENSIONS = [
  ".csv",
  ".png",
  ".jpeg",
  ".jpg",
  ".txt",
  ".prn",
  ".xls",
  ".xlsx",
  ".xlsm",
  ".kmz",
  ".kml",
  ".doc",
  ".docx",
  ".pdf",
  ".gif",
  ".webp",
  ".bmp",
  ".tif",
  ".tiff",
  ".svg",
  ".ppt",
  ".pptx",
  ".tsv",
];

export const DELIVERABLE_FILE_ACCEPT = DELIVERABLE_ALLOWED_EXTENSIONS.join(",");

/**
 * @param {string} filename
 */
export function deliverableFileExtension(filename) {
  const name = String(filename || "").trim();
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot).toLowerCase();
}

/**
 * @param {string} filename
 */
export function isAllowedDeliverableExtension(filename) {
  const ext = deliverableFileExtension(filename);
  return ext && DELIVERABLE_ALLOWED_EXTENSIONS.includes(ext);
}

/**
 * @param {string} filename
 */
export function deliverableExtensionError(filename) {
  const name = String(filename || "").trim();
  if (!name) return "Each file must have a filename.";
  if (isAllowedDeliverableExtension(name)) return null;
  const ext = deliverableFileExtension(name) || "(no extension)";
  return `${name}: file type ${ext} is not allowed for deliverable upload.`;
}
