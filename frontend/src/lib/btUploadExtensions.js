/** BT Upload extension allowlist (folder / File(s) pick). */
export const BT_UPLOAD_ALLOWED_EXTENSIONS = [
  ".csv",
  ".txt",
  ".md",
  ".xls",
  ".xlsx",
  ".xlsm",
  ".xlsb",
  ".kmz",
  ".kml",
  ".pdf",
  ".doc",
  ".docx",
  ".jpeg",
  ".jpg",
  ".png",
  ".zraw",
  ".zip",
  ".tmp",
  ".jxr",
  ".webp",
  ".pptx",
  ".db"
];

export const BT_UPLOAD_FILE_ACCEPT = BT_UPLOAD_ALLOWED_EXTENSIONS.join(",");

/** Short label for validation errors. */
export const BT_UPLOAD_ALLOWED_TYPES_LABEL =
  "csv, txt, md, xls, xlsx, xlsm, kmz, kml, pdf, doc, docx, jpeg, jpg, png, zraw, zip";

/**
 * @param {string} filename
 */
export function btUploadFileExtension(filename) {
  const name = String(filename || "").trim();
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot).toLowerCase();
}

/**
 * @param {string} filename
 */
export function isAllowedBtUploadExtension(filename) {
  const ext = btUploadFileExtension(filename);
  return ext && BT_UPLOAD_ALLOWED_EXTENSIONS.includes(ext);
}

/**
 * @param {string} filename
 */
export function btUploadExtensionError(filename) {
  const name = String(filename || "").trim();
  if (!name) return "Each file must have a filename.";
  if (isAllowedBtUploadExtension(name)) return null;
  const ext = btUploadFileExtension(name) || "no extension";
  return `${name} (${ext}) is not an allowed BT Upload file type`;
}

/**
 * @param {import("./uploadClassification.js").FileItem} item
 * @returns {{ relativePath: string; fileName: string; extension: string } | null}
 */
export function disallowedBtUploadFile(item) {
  const relativePath = item.relativePath || item.file?.name || "";
  const fileName = relativePath.replace(/\\/g, "/").split("/").pop() || relativePath;
  if (isAllowedBtUploadExtension(fileName)) return null;
  return {
    relativePath,
    fileName,
    extension: btUploadFileExtension(fileName) || "(no extension)",
  };
}

/**
 * @param {import("./uploadClassification.js").FileItem[]} fileItems
 */
export function findDisallowedBtUploadFiles(fileItems) {
  if (!fileItems?.length) return [];
  return fileItems.map(disallowedBtUploadFile).filter(Boolean);
}

/**
 * @param {ReturnType<typeof findDisallowedBtUploadFiles>} disallowedFiles
 */
export function formatDisallowedBtUploadFilesAlert(disallowedFiles) {
  if (!disallowedFiles?.length) return null;
  const count = disallowedFiles.length;
  const lines = disallowedFiles
    .slice(0, 6)
    .map((f) => `${f.fileName}: ${f.extension} is not an allowed BT Upload file type`);
  const more = count > 6 ? `\n(+${count - 6} more)` : "";
  const extList = [...new Set(disallowedFiles.map((f) => f.extension))].join(", ");
  return {
    summary: `${count} selected file${count === 1 ? "" : "s"} ${count === 1 ? "has" : "have"} a file type that BT Upload does not allow (${extList}). Allowed: ${BT_UPLOAD_ALLOWED_TYPES_LABEL}.`,
    technical: `${lines.join("\n")}${more}`,
  };
}
