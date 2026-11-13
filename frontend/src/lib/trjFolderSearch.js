export function buildTrjFolderSearchIndex(folders, parentPrefix = "") {
  if (!Array.isArray(folders)) return [];

  const parent = String(parentPrefix || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/?$/, "/");

  return folders.map((folder) => {
    const normalized = String(folder || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const relative = parent && normalized.startsWith(parent)
      ? normalized.slice(parent.length)
      : normalized;
    return { folder, searchText: relative.toLowerCase() };
  });
}

export function filterTrjFolderSearchIndex(entries, query) {
  const rows = Array.isArray(entries) ? entries : [];
  const normalizedQuery = String(query || "").trim().toLowerCase();
  if (!normalizedQuery) return rows.map(({ folder }) => folder);
  return rows
    .filter(({ searchText }) => searchText.includes(normalizedQuery))
    .map(({ folder }) => folder);
}
