import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchUploadLimits, initResumableUpload } from "./api/upload.js";
import { processMetrocountTxt } from "./api/metrocount.js";
import { mapPool, uploadFileResumable } from "./lib/gcsResumable.js";
import { friendlyTopLevelApiError, friendlyUploadFailure } from "./lib/uploadErrors.js";

const MANUAL_COUNT_FOLDERS = ["Bikes", "Peds", "Cars", "Trucks", "Buses", "Duals", "TTST"];
const GENERATED_FOLDERS = [
  "Manual-counts",
  ...MANUAL_COUNT_FOLDERS.map((name) => `Manual-counts/${name}`),
  "Supporting-files",
];
const GENERATED_ROOT_PREFIX = "moved-from-storage";
const EXCEL_EXTENSIONS = new Set([".xlsx", ".xls", ".xlsm"]);
const UPLOAD_TABS = [
  { id: "bt", label: "BT Upload", short: "BT", subtitle: "" },
  { id: "trj", label: "TRJ Upload", short: "TRJ", subtitle: "" },
  { id: "metrocount", label: "Metrocount TXT Upload", short: "Metrocount TXT", subtitle: "" },
];
/** @typedef {{ file: File; relativePath: string }} FileItem */

function getBaseName(path) {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).pop() || path;
}

function getExtension(fileName) {
  const dotIx = fileName.lastIndexOf(".");
  return dotIx > 0 ? fileName.slice(dotIx).toLowerCase() : "";
}

function getPathInsideSelectedRoot(path) {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join("/") : getBaseName(path);
}

function metrocountFileKey(file) {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

async function detectMetrocountKind(file) {
  try {
    const head = await file.slice(0, 65536).text();
    const lines = head
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 20);
    if (!lines.length) return "unknown";
    if (lines.some((line) => line.startsWith("*BEGIN"))) return "class";
    if (lines.some((line) => /^\d{6}\s+\d{4}\s+[12]\s+/.test(line))) return "class";
    const text = lines.join("\n").toLowerCase();
    if (text.includes("event list report") || text.includes("column legend:")) return "volume";
    return "unknown";
  } catch {
    return "unknown";
  }
}

function kindBadgeLabel(kind) {
  if (kind === "class") return "CLASS";
  if (kind === "volume") return "VOLUME";
  return "PENDING";
}

function isSafePathSegment(value) {
  const trimmed = value.trim();
  return Boolean(trimmed) && !/[\\/]/.test(trimmed) && trimmed !== "." && trimmed !== "..";
}

function parseProjectInput(value) {
  const trimmed = value.trim();
  if (!isSafePathSegment(trimmed)) return null;

  const parts = trimmed.split("-");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;

  if (parts.length >= 3) {
    return [parts.slice(0, 2).join("-"), parts.slice(2).join("-")];
  }

  return [trimmed];
}

function isLocationsListExcel(fileName, ext) {
  if (!EXCEL_EXTENSIONS.has(ext)) return false;
  const searchable = fileName.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  return /\blocations?\s*list\b/.test(searchable);
}

function classifyFileItem(item) {
  const fileName = getBaseName(item.relativePath);
  const lowerName = fileName.toLowerCase();
  const searchableName = lowerName.replace(/[^a-z0-9]+/g, " ");
  const ext = getExtension(fileName);

  if (isLocationsListExcel(fileName, ext)) {
    return { folder: "Manual-counts", fileName };
  }

  if (ext !== ".csv") {
    return { folder: "Supporting-files", fileName: getPathInsideSelectedRoot(item.relativePath) };
  }

  const manualRules = [
    { folder: "Manual-counts/TTST", pattern: /\bttst\b/ },
    { folder: "Manual-counts/Duals", pattern: /\bduals?\b/ },
    { folder: "Manual-counts/Trucks", pattern: /\btrucks?\b/ },
    { folder: "Manual-counts/Buses", pattern: /\bbus(?:es)?\b/ },
    { folder: "Manual-counts/Peds", pattern: /\b(?:peds?|pedestrian)\b/ },
    { folder: "Manual-counts/Bikes", pattern: /\bbikes?\b/ },
    { folder: "Manual-counts/Cars", pattern: /\bcars?\b/ },
  ];

  const match = manualRules.find((rule) => rule.pattern.test(searchableName));
  return match ? { folder: match.folder, fileName } : { folder: "Supporting-files", fileName };
}

function buildGeneratedUploadPlan(items) {
  const byFolder = new Map(GENERATED_FOLDERS.map((folder) => [folder, []]));
  const uploadItems = [];

  for (const item of items) {
    const route = classifyFileItem(item);
    const generatedPath = `${route.folder}/${route.fileName}`;
    const row = { ...item, generatedPath, generatedFolder: route.folder, fileName: route.fileName };
    byFolder.get(route.folder)?.push(row);
    uploadItems.push(row);
  }

  return {
    byFolder: GENERATED_FOLDERS.map((folder) => ({ folder, files: byFolder.get(folder) || [] })),
    uploadItems,
    totalClassified: uploadItems.length,
  };
}

/**
 * Walk a directory handle from showDirectoryPicker (Chrome / Edge).
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} basePath
 * @returns {Promise<{ items: FileItem[] }>}
 */
async function collectFilesFromDirectoryHandle(dirHandle, basePath = "") {
  const items = [];
  for await (const [name, handle] of dirHandle.entries()) {
    const path = basePath + name;
    if (handle.kind === "file") {
      const file = await handle.getFile();
      items.push({ file, relativePath: path });
    } else if (handle.kind === "directory") {
      const sub = await collectFilesFromDirectoryHandle(handle, `${path}/`);
      items.push(...sub.items);
    }
  }
  return { items };
}

/**
 * Read a dropped folder via webkit FileSystemEntry API (Chrome / Edge).
 * @param {FileSystemDirectoryEntry} dirEntry
 * @param {string} basePath prefix ending with / for paths under this directory
 * @returns {Promise<FileItem[]>}
 */
async function collectFilesFromDropDirectory(dirEntry, basePath) {
  const items = [];
  const reader = dirEntry.createReader();

  while (true) {
    const batch = await new Promise((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;

    for (const entry of batch) {
      const path = basePath + entry.name;
      if (entry.isFile) {
        const file = await new Promise((resolve, reject) => {
          /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject);
        });
        items.push({ file, relativePath: path });
      } else if (entry.isDirectory) {
        const nested = await collectFilesFromDropDirectory(
          /** @type {FileSystemDirectoryEntry} */ (entry),
          `${path}/`
        );
        items.push(...nested);
      }
    }
  }

  return items;
}

/**
 * @param {FileItem[]} items
 * @returns {{
 *   totalFiles: number;
 *   byExtension: [string, number][];
 *   nestedFoldersWithCounts: { path: string; fileCount: number }[];
 *   nestedCount: number;
 *   rootName: string;
 * } | null}
 */
function computeFolderSelectionSummary(items) {
  if (!items.length) return null;
  const byExt = new Map();
  const dirPrefixes = new Set();
  const firstPath = items[0].relativePath.replace(/\\/g, "/");
  const rootSeg = firstPath.split("/").filter(Boolean)[0] || "";

  for (const { relativePath } of items) {
    const norm = relativePath.replace(/\\/g, "/");
    const parts = norm.split("/").filter(Boolean);
    if (!parts.length) continue;
    const fileName = parts[parts.length - 1];
    const dotIx = fileName.lastIndexOf(".");
    const ext = dotIx > 0 ? fileName.slice(dotIx).toLowerCase() : "(no extension)";
    byExt.set(ext, (byExt.get(ext) || 0) + 1);
    for (let i = 1; i < parts.length; i++) {
      dirPrefixes.add(`${parts.slice(0, i).join("/")}/`);
    }
  }

  const rootPrefix = rootSeg ? `${rootSeg}/` : "";
  const nestedFull = Array.from(dirPrefixes)
    .filter((p) => (rootPrefix ? p.length > rootPrefix.length && p.startsWith(rootPrefix) : p.split("/").filter(Boolean).length > 1))
    .sort();

  const nestedRelative = nestedFull.map((p) =>
    rootPrefix && p.startsWith(rootPrefix) ? p.slice(rootPrefix.length) : p
  );

  const byExtSorted = Array.from(byExt.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );

  const rootPrefixForCount = rootSeg ? `${rootSeg}/` : "";
  const nestedFoldersWithCounts = nestedRelative.map((rel) => {
    const absPrefix = rootPrefixForCount + rel;
    let fileCount = 0;
    for (const { relativePath } of items) {
      const norm = relativePath.replace(/\\/g, "/");
      if (norm.startsWith(absPrefix)) fileCount += 1;
    }
    return { path: rel, fileCount };
  }).sort((a, b) => a.path.localeCompare(b.path));

  return {
    totalFiles: items.length,
    byExtension: byExtSorted,
    nestedFoldersWithCounts,
    nestedCount: nestedRelative.length,
    rootName: rootSeg,
  };
}

function CheckUploadedIcon({ className = "" }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function Spinner({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className="animate-spin"
      style={{ display: "inline-block" }}
    >
      <circle
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="40 60"
      />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="5" />
      <line x1="12" y1="1" x2="12" y2="3" />
      <line x1="12" y1="21" x2="12" y2="23" />
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
      <line x1="1" y1="12" x2="3" y2="12" />
      <line x1="21" y1="12" x2="23" y2="12" />
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

export default function App() {
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [activeUploadTab, setActiveUploadTab] = useState("bt");
  const [projectId, setProjectId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [folderLabel, setFolderLabel] = useState("");
  const [fileItems, setFileItems] = useState([]);
  const [clientHint, setClientHint] = useState("");
  const [loading, setLoading] = useState(false);
  /** Top banner: short summary for everyone; optional technical line for support. */
  const [bannerAlert, setBannerAlert] = useState(null);
  const [result, setResult] = useState(null);
  /** Rows that failed last time — Retry uploads only these. */
  const [retryQueue, setRetryQueue] = useState([]);
  const [uploadLimits, setUploadLimits] = useState(null);
  /** Progress across the current batch: bytes uploaded / total bytes. */
  const [uploadProgress, setUploadProgress] = useState(null);
  const folderInputRef = useRef(null);
  const [folderDragActive, setFolderDragActive] = useState(false);
  /** After ≥1 file uploaded: hide validation card + Upload until user picks / drops a folder again. */
  const [postUploadMinimalUi, setPostUploadMinimalUi] = useState(false);

  const supportsDirectoryPicker =
    typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  useLayoutEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    if (activeUploadTab === "metrocount") {
      el.removeAttribute("webkitdirectory");
      el.removeAttribute("directory");
      el.setAttribute("multiple", "");
      el.setAttribute("accept", ".txt,text/plain");
      return;
    }
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
    el.setAttribute("multiple", "");
    el.removeAttribute("accept");
  }, [activeUploadTab]);

  useEffect(() => {
    let cancelled = false;
    fetchUploadLimits()
      .then((data) => {
        if (!cancelled) setUploadLimits(data);
      })
      .catch(() => {
        if (!cancelled) setUploadLimits(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const d = isDarkMode;
  const selectedUploadType = useMemo(
    () => UPLOAD_TABS.find((tab) => tab.id === activeUploadTab) || UPLOAD_TABS[0],
    [activeUploadTab]
  );
  const theme = useMemo(
    () => ({
      bg: d ? "bg-[#070d1a]" : "bg-slate-50",
      card: d ? "bg-[#0e1829] border-[#1e3052]" : "bg-white border-slate-200",
      cardInner: d ? "bg-[#081020] border-[#1e3052]" : "bg-slate-50 border-slate-200",
      text: d ? "text-slate-100" : "text-slate-900",
      textSub: d ? "text-slate-400" : "text-slate-500",
      textMuted: d ? "text-slate-500" : "text-slate-400",
      input: d
        ? "bg-[#0a1525] border-[#1e3052] text-slate-100 placeholder:text-slate-600"
        : "bg-white border-slate-300 text-slate-900 placeholder:text-slate-400",
      inputFocus: "focus:border-blue-500 focus:ring-blue-500/20",
      btn: d ? "bg-blue-600 hover:bg-blue-500 text-white active:bg-blue-700" : "bg-blue-600 hover:bg-blue-700 text-white active:bg-blue-800",
      btnDisabled: d ? "bg-[#1a2a42] text-slate-600 cursor-not-allowed" : "bg-slate-200 text-slate-400 cursor-not-allowed",
      divider: d ? "border-[#1e3052]" : "border-slate-200",
      success: d ? "bg-emerald-950/40 border-emerald-700/50 text-emerald-300" : "bg-emerald-50 border-emerald-300 text-emerald-800",
      warning: d ? "bg-amber-950/40 border-amber-700/50 text-amber-300" : "bg-amber-50 border-amber-300 text-amber-800",
      errBox: d ? "bg-red-950/40 border-red-700/50 text-red-300" : "bg-red-50 border-red-300 text-red-800",
      moreBtn:
        d
          ? "mt-2 text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#1e3052] text-blue-400 hover:bg-[#1e3052]/60 transition-colors"
          : "mt-2 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-300 text-blue-700 hover:bg-slate-100 transition-colors",
    }),
    [d]
  );

  const folderSummary = useMemo(() => computeFolderSelectionSummary(fileItems), [fileItems]);
  const generatedPlan = useMemo(() => buildGeneratedUploadPlan(fileItems), [fileItems]);
  const metrocountPlan = useMemo(() => {
    const skipped = [];
    const tasks = [];
    const seen = new Set();
    for (const item of fileItems) {
      const fileName = getBaseName(item.relativePath);
      const ext = getExtension(fileName);
      if (ext !== ".txt") {
        skipped.push(`${fileName}: only .txt files are accepted for MetroCount DB processing`);
        continue;
      }
      const key = fileName.toLowerCase();
      if (seen.has(key)) {
        skipped.push(`${fileName}: duplicate filename in selected folder`);
        continue;
      }
      seen.add(key);
      tasks.push({ ...item, fileName, predictedKind: item.mcKind || "unknown" });
    }
    return { tasks, skipped };
  }, [fileItems]);
  const projectPathSegments = useMemo(() => parseProjectInput(projectId), [projectId]);
  const destinationPrefix = useMemo(() => {
    const location = locationId.trim();
    return projectPathSegments && location
      ? `${GENERATED_ROOT_PREFIX}/${projectPathSegments.join("/")}/${location}`
      : "";
  }, [projectPathSegments, locationId]);
  const projectIdValid = Boolean(projectPathSegments);
  const locationIdValid = isSafePathSegment(locationId);
  const destinationReady = projectIdValid && locationIdValid;
  const metrocountDestinationReady = true;
  const generatedPlanReady = activeUploadTab === "metrocount" ? metrocountPlan.tasks.length > 0 : generatedPlan.totalClassified > 0;
  const readyFileCount = activeUploadTab === "metrocount" ? metrocountPlan.tasks.length : generatedPlan.totalClassified;

  const uploadedTypeRows = useMemo(() => {
    const list = result?.uploaded;
    if (!Array.isArray(list) || !list.length) return [];
    const counts = new Map();
    for (const item of list) {
      const fileName = getBaseName(item.filename || "");
      const ext = getExtension(fileName) || "(no extension)";
      counts.set(ext, (counts.get(ext) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([ext, count]) => ({ ext, count }));
  }, [result?.uploaded]);

  const inputCls = `w-full rounded-lg border px-3.5 py-2.5 text-sm transition-all duration-150 focus:outline-none focus:ring-2 ${theme.input} ${theme.inputFocus}`;
  const labelCls = `block text-xs font-semibold uppercase tracking-wider mb-1.5 ${theme.textMuted}`;

  const onSwitchUploadTab = (tabId) => {
    if (tabId === activeUploadTab) return;
    setActiveUploadTab(tabId);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setClientHint("");
    setFolderLabel("");
    setFileItems([]);
    setPostUploadMinimalUi(false);
    setUploadProgress(null);
    if (tabId === "metrocount") {
      setProjectId("");
      setLocationId("");
    }
  };

  const appendMetrocountItems = async (incomingFiles) => {
    const txtOnly = incomingFiles.filter((file) => getExtension(file.name) === ".txt");
    if (!txtOnly.length) {
      setBannerAlert({ summary: "MetroCount accepts .txt files only." });
      return;
    }
    const seen = new Set(fileItems.map((item) => metrocountFileKey(item.file)));
    const dedupedIncoming = [];
    for (const file of txtOnly) {
      const key = metrocountFileKey(file);
      if (seen.has(key)) continue;
      seen.add(key);
      dedupedIncoming.push({ file, relativePath: file.name, mcKind: await detectMetrocountKind(file) });
    }
    if (!dedupedIncoming.length) {
      setBannerAlert({ summary: "All selected files are already in queue." });
      return;
    }
    const next = [...fileItems, ...dedupedIncoming];
    setFileItems(next);
    setFolderLabel(`${next.length} MetroCount file(s)`);
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
    setClientHint("");
  };

  const removeMetrocountQueueItem = (itemKey) => {
    const next = fileItems.filter((item) => metrocountFileKey(item.file) !== itemKey);
    setFileItems(next);
    setFolderLabel(next.length ? `${next.length} MetroCount file(s)` : "");
    setPostUploadMinimalUi(false);
  };

  const clearMetrocountQueue = () => {
    setFileItems([]);
    setFolderLabel("");
    setPostUploadMinimalUi(false);
  };

  const applyPickedItems = (items, rootName) => {
    setFolderLabel(rootName);
    setFileItems(items);
    setPostUploadMinimalUi(false);
    setRetryQueue([]);
    if (!items.length) {
      setClientHint("No files found in this folder.");
      return;
    }
    setClientHint("");
  };

  const onPickFolderLegacy = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setClientHint("");

    if (!list.length) {
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      return;
    }

    if (activeUploadTab === "metrocount") {
      const txtOnly = list.filter((file) => getExtension(file.name) === ".txt");
      const dropped = list.length - txtOnly.length;
      if (dropped > 0) {
        setBannerAlert({ summary: `${dropped} non-TXT file(s) were ignored.` });
      }
      await appendMetrocountItems(txtOnly);
      return;
    }

    const root = list[0].webkitRelativePath?.split("/")[0] || "folder";
    const items = [];
    for (const f of list) {
      const rel = f.webkitRelativePath || f.name;
      items.push({ file: f, relativePath: rel });
    }
    applyPickedItems(items, root);
  };

  const onFolderDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderDragActive(false);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setClientHint("");

    if (activeUploadTab === "metrocount") {
      const droppedFiles = Array.from(e.dataTransfer.files || []);
      if (!droppedFiles.length) {
        setBannerAlert({ summary: "Drop .txt files here." });
        return;
      }
      const txtOnly = droppedFiles.filter((file) => getExtension(file.name) === ".txt");
      if (!txtOnly.length) {
        setBannerAlert({ summary: "MetroCount accepts .txt files only." });
        return;
      }
      const dropped = droppedFiles.length - txtOnly.length;
      if (dropped > 0) {
        setBannerAlert({ summary: `${dropped} non-TXT file(s) were ignored.` });
      }
      await appendMetrocountItems(txtOnly);
      return;
    }

    const dtItems = [...e.dataTransfer.items];
    const dirEntries = [];
    for (const dtItem of dtItems) {
      const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
      if (entry?.isDirectory) {
        dirEntries.push(/** @type {FileSystemDirectoryEntry} */ (entry));
      }
    }

    if (dirEntries.length === 0) {
      const hasFile = dtItems.some((dtItem) => {
        const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
        return entry?.isFile;
      });
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      setBannerAlert({
        summary: hasFile ? "Drop a folder, not individual files." : "Drop a folder here.",
      });
      return;
    }

    if (dirEntries.length > 1) {
      setBannerAlert({ summary: "Please drop one folder at a time." });
      return;
    }

    const root = dirEntries[0];
    try {
      const collected = await collectFilesFromDropDirectory(root, `${root.name}/`);
      applyPickedItems(collected, root.name);
    } catch (err) {
      setFolderLabel("");
      setFileItems([]);
      setPostUploadMinimalUi(false);
      setBannerAlert({ summary: err?.message || "Could not read the dropped folder." });
    }
  };

  const onSelectFolder = async () => {
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setClientHint("");

    if (activeUploadTab === "metrocount") {
      folderInputRef.current?.click();
      return;
    }

    if (supportsDirectoryPicker) {
      try {
        const dirHandle = await window.showDirectoryPicker();
        const rootPrefix = `${dirHandle.name}/`;
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, rootPrefix);
        applyPickedItems(items, dirHandle.name);
      } catch (err) {
        if (err?.name === "AbortError") return;
        setFolderLabel("");
        setFileItems([]);
        setPostUploadMinimalUi(false);
        setClientHint("");
        setBannerAlert({ summary: err?.message || "Could not open folder." });
      }
      return;
    }

    folderInputRef.current?.click();
  };

  const executeResumableUpload = async (rows, limits, requestId) => {
    const refreshedConcurrent = limits.max_concurrent_resumable;
    const totalBytes = rows.reduce((acc, r) => acc + r.file.size, 0);
    if (rows.length === 0) {
      return { uploaded: [], errorItems: [], failedRows: [] };
    }

    setUploadProgress({ done: 0, total: totalBytes });
    const bytesByFile = new Map(rows.map((t) => [t.generatedPath, 0]));

    const bumpProgress = (path, loaded) => {
      bytesByFile.set(path, loaded);
      let done = 0;
      for (const t of rows) done += bytesByFile.get(t.generatedPath) || 0;
      setUploadProgress({ done, total: totalBytes });
    };

    const origin = typeof window !== "undefined" ? window.location.origin : undefined;

    const outcomes = await mapPool(rows, refreshedConcurrent, async (row) => {
      try {
        const init = await initResumableUpload(
          {
            destination_prefix: destinationPrefix,
            object_name: row.generatedPath,
            content_type: row.file.type || "application/octet-stream",
            size_bytes: row.file.size,
            upload_origin: origin,
          },
          requestId
        );
        await uploadFileResumable(init.upload_url, row.file, {
          onProgress: (loaded) => bumpProgress(row.generatedPath, loaded),
        });
        return {
          ok: true,
          row,
          filename: row.generatedPath,
          gcs_path: init.gcs_uri,
          size_bytes: row.file.size,
        };
      } catch (e) {
        const raw = e?.message || String(e);
        const { summary, technical } = friendlyUploadFailure(raw, e);
        return { ok: false, row, filename: row.generatedPath, summary, technical };
      }
    });

    const uploaded = [];
    const errorItems = [];
    const failedRows = [];
    for (const o of outcomes) {
      if (o.ok) {
        uploaded.push({ filename: o.filename, gcs_path: o.gcs_path, size_bytes: o.size_bytes });
      } else {
        errorItems.push({ path: o.filename, summary: o.summary, technical: o.technical });
        failedRows.push(o.row);
      }
    }
    return { uploaded, errorItems, failedRows };
  };

  const executeMetrocountProcess = async (rows, requestId) => {
    const totalBytes = rows.reduce((acc, row) => acc + row.file.size, 0);
    setUploadProgress({ done: 0, total: totalBytes || 1 });
    let doneBytes = 0;

    const projectRef = undefined;
    const outcomes = await mapPool(rows, 2, async (row) => {
      try {
        const data = await processMetrocountTxt(row.file, projectRef, requestId);
        doneBytes += row.file.size;
        setUploadProgress({ done: doneBytes, total: totalBytes || 1 });
        return { ok: true, row, data };
      } catch (e) {
        doneBytes += row.file.size;
        setUploadProgress({ done: doneBytes, total: totalBytes || 1 });
        const raw = e?.message || String(e);
        const { summary, technical } = friendlyUploadFailure(raw, e);
        return { ok: false, row, summary, technical };
      }
    });

    const uploaded = [];
    const skipped = [...metrocountPlan.skipped];
    const errorItems = [];
    const dbRows = [];

    for (const outcome of outcomes) {
      if (!outcome.ok) {
        errorItems.push({ path: outcome.row.fileName, summary: outcome.summary, technical: outcome.technical });
        continue;
      }
      const data = outcome.data;
      dbRows.push({
        fileName: outcome.row.fileName,
        db_saved: data.db_saved,
        duplicate_skipped: data.duplicate_skipped,
        inserted_count: data.inserted_count,
        run_trans_id: data.run_trans_id,
        source_trans_id: data.source_trans_id,
        existing_trans_id: data.existing_trans_id,
        kind: data.kind,
      });
      if (data.db_saved) {
        uploaded.push({ filename: outcome.row.fileName, gcs_path: data.source_trans_id || data.run_trans_id || "db", size_bytes: outcome.row.file.size });
      } else if (data.duplicate_skipped) {
        skipped.push(`${outcome.row.fileName}: duplicate already processed`);
      } else {
        errorItems.push({ path: outcome.row.fileName, summary: "Processed but not saved to database", technical: JSON.stringify(data) });
      }
    }

    return { uploaded, skipped, errorItems, dbRows };
  };

  const onUpload = async () => {
    if (activeUploadTab === "metrocount") {
      if (!fileItems.length || !generatedPlanReady) return;
    } else if (!fileItems.length || !destinationReady || !generatedPlanReady || !destinationPrefix) {
      return;
    }

    const requestId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    setLoading(true);
    setBannerAlert(null);
    setResult(null);
    setRetryQueue([]);
    setUploadProgress(null);

    const bucketName = uploadLimits?.bucket ?? "";

    try {
      if (activeUploadTab === "metrocount") {
        const { uploaded, skipped, errorItems, dbRows } = await executeMetrocountProcess(metrocountPlan.tasks, requestId);
        setResult({
          uploaded,
          skipped,
          errorItems,
          dbRows,
          total_files: fileItems.length,
          bucket: "database",
        });
        setRetryQueue([]);
        if (uploaded.length > 0 || dbRows.length > 0) {
          setPostUploadMinimalUi(true);
          setFolderLabel("");
          setFileItems([]);
          setProjectId("");
          setLocationId("");
        }
        return;
      }

      let limits = uploadLimits;
      if (!limits) {
        limits = await fetchUploadLimits(requestId);
        setUploadLimits(limits);
      }

      const refreshedMaxFile = limits.max_file_mb * 1024 * 1024;
      const refreshedMaxTotal = limits.max_total_mb * 1024 * 1024;

      const skipped = [];
      const tasks = [];
      for (const row of generatedPlan.uploadItems) {
        if (row.file.size > refreshedMaxFile) {
          skipped.push(`${row.generatedPath}: exceeds per-file limit (${limits.max_file_mb} MB)`);
          continue;
        }
        tasks.push(row);
      }

      if (tasks.length === 0) {
        setBannerAlert({
          summary: skipped.length
            ? `No files meet the size limit (${limits.max_file_mb} MB per file).`
            : "Nothing to upload.",
          technical: `Request id: ${requestId}`,
        });
        setResult({
          uploaded: [],
          skipped,
          errorItems: [],
          total_files: generatedPlan.uploadItems.length,
          bucket: limits.bucket,
        });
        return;
      }

      const totalBytes = tasks.reduce((acc, r) => acc + r.file.size, 0);
      if (totalBytes > refreshedMaxTotal) {
        setBannerAlert({
          summary: `This folder is too large for one batch (over ${limits.max_total_mb} MB). Split the upload or ask your administrator to raise the limit.`,
          technical: `Approx. ${(totalBytes / (1024 * 1024)).toFixed(1)} MB. Request id: ${requestId}`,
        });
        return;
      }

      const { uploaded, errorItems, failedRows } = await executeResumableUpload(tasks, limits, requestId);

      setResult({
        uploaded,
        skipped,
        errorItems,
        total_files: generatedPlan.uploadItems.length,
        bucket: limits.bucket || bucketName,
      });

      setRetryQueue(failedRows);

      if (uploaded.length > 0) {
        setPostUploadMinimalUi(true);
      }
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({ summary, technical });
    } finally {
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const onRetryFailed = async () => {
    if (!retryQueue.length || !destinationReady || !destinationPrefix || loading) return;

    const requestId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    setLoading(true);
    setBannerAlert(null);
    const retried = [...retryQueue];

    try {
      let limits = uploadLimits;
      if (!limits) {
        limits = await fetchUploadLimits(requestId);
        setUploadLimits(limits);
      }

      const { uploaded: newOk, errorItems: newErr, failedRows } = await executeResumableUpload(
        retried,
        limits,
        requestId
      );

      setResult((prev) => {
        if (!prev) {
          return {
            uploaded: newOk,
            skipped: [],
            errorItems: newErr,
            total_files: retried.length,
            bucket: limits.bucket,
          };
        }
        const retriedPaths = new Set(retried.map((r) => r.generatedPath));

        /** Merge by full object path so retries replace/add rows reliably (fixes counts after Retry). */
        const uploadedByPath = new Map();
        for (const u of prev.uploaded || []) {
          if (u?.filename) uploadedByPath.set(u.filename, u);
        }
        for (const u of newOk || []) {
          if (u?.filename) uploadedByPath.set(u.filename, u);
        }
        const uploadedMerged = [...uploadedByPath.values()];

        const errorItemsMerged = [...(prev.errorItems || []).filter((e) => !retriedPaths.has(e.path)), ...newErr];

        return {
          ...prev,
          uploaded: uploadedMerged,
          errorItems: errorItemsMerged,
        };
      });

      setRetryQueue(failedRows);

      if (newOk.length > 0) {
        setPostUploadMinimalUi(true);
      }
    } catch (err) {
      const { summary, technical } = friendlyTopLevelApiError(err, requestId);
      setBannerAlert({ summary, technical });
    } finally {
      setLoading(false);
      setUploadProgress(null);
    }
  };

  const canUpload =
    activeUploadTab === "metrocount"
      ? fileItems.length > 0 && metrocountDestinationReady && generatedPlanReady && !loading
      : fileItems.length > 0 && destinationReady && generatedPlanReady && !loading;

  const canRetryFailed =
    retryQueue.length > 0 && destinationReady && Boolean(destinationPrefix) && !loading;

  return (
    <div className={`min-h-screen transition-colors duration-300 ${theme.bg}`}>
      <header
        className={`sticky top-0 z-50 border-b backdrop-blur-xl ${
          d ? "bg-[#0a1525]/90 border-[#1e3052]" : "bg-white/90 border-slate-200"
        } shadow-sm`}
      >
        <div className="mx-auto max-w-3xl px-6 h-14 flex items-center justify-between">
          <div>
            <span className={`text-sm font-bold ${theme.text}`}>{selectedUploadType.label}</span>
            <span className={`ml-2 text-xs ${theme.textSub}`}>{selectedUploadType.subtitle}</span>
          </div>
          <button
            type="button"
            onClick={() => setIsDarkMode((v) => !v)}
            className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold border transition-all duration-200 ${
              d
                ? "bg-[#0a1525] border-[#1e3052] text-slate-300 hover:border-blue-600"
                : "bg-slate-100 border-slate-200 text-slate-600 hover:border-blue-400"
            }`}
          >
            {d ? <SunIcon /> : <MoonIcon />}
            {d ? "Light" : "Dark"}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-8 space-y-5">
        <section className={`rounded-2xl border p-2 transition-all duration-200 ${theme.card}`}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {UPLOAD_TABS.map((tab) => {
              const active = tab.id === activeUploadTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSwitchUploadTab(tab.id)}
                  className={`rounded-xl border px-4 py-3 text-left transition-all duration-150 ${
                    active
                      ? d
                        ? "border-blue-500 bg-blue-950/40"
                        : "border-blue-500 bg-blue-50"
                      : d
                        ? "border-[#1e3052] hover:border-blue-500/60"
                        : "border-slate-200 hover:border-blue-300"
                  }`}
                  aria-pressed={active}
                >
                  <p className={`text-sm font-bold ${theme.text}`}>{tab.short}</p>
                  <p className={`text-xs mt-1 ${theme.textSub}`}>{tab.label}</p>
                </button>
              );
            })}
          </div>
        </section>

        <section className={`rounded-2xl border p-6 transition-all duration-200 ${theme.card}`}>
          <div className="flex items-center gap-2 mb-2">
            <div className="h-2 w-2 rounded-full bg-blue-500" />
            <h2 className={`text-lg font-bold ${theme.text}`}>{selectedUploadType.label}</h2>
          </div>
          <p className={`text-sm mb-6 ${theme.textSub}`}>
            {activeUploadTab === "metrocount"
              ? <>Upload MetroCount TXT files. Project ID is inferred from each numeric filename.</>
              : <>
                  Enter the target <strong className={theme.text}>Project ID</strong> and{" "}
                  <strong className={theme.text}>Location / Custom ID</strong>. This tool can upload your folder directly to
                  GCS.
                </>}
          </p>

          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              {activeUploadTab !== "metrocount" && (
              <div>
                <label className={labelCls}>
                  Project ID <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="e.g. 26-360050"
                  className={inputCls}
                  autoComplete="off"
                />
                {projectPathSegments?.length > 1 && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>
                    Extension <span className="font-mono">{projectPathSegments[1]}</span> will be created under{" "}
                    <span className="font-mono">{projectPathSegments[0]}</span>.
                  </p>
                )}
                {projectId.trim() && !projectIdValid && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>
                    Use one folder name only. Do not include slashes, <span className="font-mono">.</span>, or{" "}
                    <span className="font-mono">..</span>.
                  </p>
                )}
              </div>
              )}
              {activeUploadTab !== "metrocount" && (
              <div>
                <label className={labelCls}>
                  Location / Custom ID <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  placeholder="e.g. 360050 or 001"
                  className={inputCls}
                  autoComplete="off"
                />
                {locationId.trim() && !locationIdValid && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>
                    Use one folder name only. Do not include slashes, <span className="font-mono">.</span>, or{" "}
                    <span className="font-mono">..</span>.
                  </p>
                )}
              </div>
              )}
              {activeUploadTab !== "metrocount" && destinationPrefix && destinationReady && (
                <div className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${theme.success}`}>
                  Destination is ready. The generated structure will be created automatically.
                </div>
              )}
            </div>

            <div>
              <label className={labelCls}>{activeUploadTab === "metrocount" ? "MetroCount TXT file" : "Folder"}</label>
              <input
                ref={folderInputRef}
                type="file"
                className="hidden"
                onChange={onPickFolderLegacy}
              />
              <button
                type="button"
                onClick={onSelectFolder}
                aria-label={activeUploadTab === "metrocount" ? "Choose TXT file or drag a TXT file here" : "Choose folder or drag a folder here"}
                className={`w-full rounded-2xl border-2 border-dashed min-h-[148px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors cursor-pointer ${
                  folderDragActive
                    ? d
                      ? "border-blue-500 bg-blue-950/35 ring-2 ring-blue-500/40"
                      : "border-blue-500 bg-blue-50 ring-2 ring-blue-400/50"
                    : d
                      ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
                      : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
                }`}
                onDragEnter={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  setFolderDragActive(true);
                }}
                onDragOver={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  setFolderDragActive(true);
                }}
                onDragLeave={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  const next = ev.relatedTarget;
                  if (next instanceof Node && ev.currentTarget.contains(next)) return;
                  setFolderDragActive(false);
                }}
                onDrop={onFolderDrop}
              >
                <p className={`text-base font-bold ${theme.text}`}>{activeUploadTab === "metrocount" ? "Choose TXT file" : "Choose folder"}</p>
                <p className={`text-sm max-w-sm ${theme.textSub}`}>
                  {activeUploadTab === "metrocount"
                    ? "Click to browse, or drag MetroCount .txt files onto this area."
                    : "Click to browse, or drag a folder from your computer onto this area."}
                </p>
                {folderLabel ? (
                  <p className={`mt-2 text-sm font-mono ${theme.textSub}`}>
                    {folderLabel} — {fileItems.length} file{fileItems.length === 1 ? "" : "s"}
                  </p>
                ) : null}
              </button>
              {!supportsDirectoryPicker && activeUploadTab !== "metrocount" && (
                <p className={`mt-2 text-xs ${theme.textMuted}`}>
                  This browser uses the legacy folder picker (webkit). For the native folder dialog, use Chrome or Edge on HTTPS or localhost.
                </p>
              )}
            </div>

            {activeUploadTab === "metrocount" && metrocountPlan.tasks.length > 0 && (
              <div className={`rounded-xl border p-3 ${theme.cardInner}`}>
                <div className="flex items-center justify-between mb-2">
                  <p className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>
                    Queue ({metrocountPlan.tasks.length})
                  </p>
                  <button
                    type="button"
                    onClick={clearMetrocountQueue}
                    className={`text-xs font-semibold ${theme.textSub} hover:text-blue-400`}
                  >
                    Clear
                  </button>
                </div>
                <ul className="space-y-1.5 max-h-44 overflow-y-auto">
                  {metrocountPlan.tasks.map((item, index) => {
                    const itemKey = metrocountFileKey(item.file);
                    return (
                      <li key={itemKey} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${theme.cardInner}`}>
                        <span className={`text-xs tabular-nums w-6 ${theme.textMuted}`}>{index + 1}.</span>
                        <span className={`text-xs font-mono flex-1 break-all ${theme.text}`}>{item.fileName}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${theme.textSub}`}>
                          {kindBadgeLabel(item.predictedKind)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeMetrocountQueueItem(itemKey)}
                          className="text-[11px] font-semibold text-red-400 hover:text-red-300"
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {clientHint && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  fileItems.length ? theme.warning : theme.errBox
                }`}
              >
                {clientHint}
              </div>
            )}

            {activeUploadTab !== "metrocount" && folderSummary && !postUploadMinimalUi && (
              <div className={`rounded-xl border p-4 space-y-3 ${theme.cardInner}`}>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                  <h3 className={`text-xs font-bold uppercase tracking-wider ${theme.text}`}>
                    Upload validation
                  </h3>
                </div>
                <p className={`text-sm leading-relaxed ${theme.text}`}>
                  {activeUploadTab === "metrocount" ? "Selected file" : "Selected folder"} <span className="font-mono text-blue-400">{folderLabel || folderSummary.rootName}</span>{" "}
                  contains <strong>{readyFileCount}</strong> file
                  {readyFileCount === 1 ? "" : "s"} ready to upload.
                </p>
                <div className={`mt-3 rounded-xl border px-3 py-3 sm:px-4 sm:py-3.5 ${theme.cardInner}`}>
                  <p className={`text-xs font-bold uppercase tracking-wider mb-2 ${theme.textMuted}`}>File types</p>
                  <p
                    className={`text-sm font-medium font-mono leading-snug flex flex-wrap items-baseline justify-center sm:justify-start gap-x-0.5 gap-y-1.5 ${theme.text}`}
                  >
                    {folderSummary.byExtension.map(([ext, n], i) => (
                      <Fragment key={ext}>
                        {i > 0 ? (
                          <span className={`mx-1.5 select-none text-sm font-normal ${theme.textMuted}`} aria-hidden>
                            ·
                          </span>
                        ) : null}
                        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                          <span>{ext}</span>
                          <span className="text-blue-400 tabular-nums font-semibold">({n})</span>
                        </span>
                      </Fragment>
                    ))}
                  </p>
                </div>
                <p className={`text-sm leading-relaxed border-t pt-3 ${theme.divider} ${theme.textSub}`}>
                  <strong className={theme.text}>Please review</strong> the file count and file types above before you
                  upload. The tool will organize the files automatically.
                </p>
              </div>
            )}

            {bannerAlert && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${theme.errBox}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">!</span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="leading-relaxed">{bannerAlert.summary}</p>
                    {bannerAlert.technical ? (
                      <details className={`text-xs ${theme.textMuted}`}>
                        <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                          Technical details (for support)
                        </summary>
                        <pre
                          className={`mt-2 whitespace-pre-wrap break-all rounded-lg border p-2 font-mono ${
                            d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                          }`}
                        >
                          {bannerAlert.technical}
                        </pre>
                      </details>
                    ) : null}
                  </div>
                </div>
              </div>
            )}

            {!postUploadMinimalUi && (
              <div className={`border-t pt-5 ${theme.divider}`}>
                <button
                  type="button"
                  disabled={!canUpload}
                  onClick={onUpload}
                  className={`flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold shadow-sm transition-all duration-200 ${
                    canUpload ? theme.btn : theme.btnDisabled
                  }`}
                >
                  {loading ? (
                    <>
                      <Spinner size={15} />
                      Uploading…
                    </>
                  ) : (
                    "Upload"
                  )}
                </button>
                {activeUploadTab !== "metrocount" && !destinationReady && (projectId.trim() || locationId.trim()) && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>
                    Upload stays disabled until both Project ID and Location / Custom ID are valid folder names.
                  </p>
                )}
                {activeUploadTab === "metrocount" && !fileItems.length && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>Select one or more MetroCount TXT files first.</p>
                )}
                {activeUploadTab !== "metrocount" && destinationReady && fileItems.length > 0 && !generatedPlanReady && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>
                    Upload stays disabled until there is at least one file ready for the generated structure.
                  </p>
                )}
                {activeUploadTab !== "metrocount" && destinationReady && !fileItems.length && (
                  <p className={`mt-2 text-xs ${theme.textMuted}`}>Select a folder to upload first.</p>
                )}
                {loading && uploadProgress && uploadProgress.total > 0 && (
                  <div className="mt-4 space-y-1.5">
                    <div className={`flex justify-between text-xs font-medium ${theme.textSub}`}>
                      <span>Overall progress</span>
                      <span className="tabular-nums text-blue-400">
                        {((100 * uploadProgress.done) / uploadProgress.total).toFixed(1)}%
                      </span>
                    </div>
                    <div
                      className={`h-2.5 rounded-full overflow-hidden ${d ? "bg-[#1e3052]" : "bg-slate-200"}`}
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round((100 * uploadProgress.done) / uploadProgress.total)}
                    >
                      <div
                        className="h-full bg-blue-500 transition-[width] duration-300 ease-out"
                        style={{
                          width: `${Math.min(100, (100 * uploadProgress.done) / uploadProgress.total)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {postUploadMinimalUi && (
              <p className={`text-sm leading-relaxed ${theme.textSub}`}>
                Choose another {activeUploadTab === "metrocount" ? "TXT file set" : "folder"} (click or drag above) to {activeUploadTab === "metrocount" ? "show" : "run validation and show"}{" "}
                <strong className={theme.text}>Upload</strong> again.
              </p>
            )}
          </div>
        </section>

        {result && (
          <section className={`rounded-2xl border p-6 space-y-4 ${theme.card}`}>
            <h3 className={`text-sm font-bold uppercase tracking-wider ${theme.text}`}>Result</h3>
            {folderSummary && !postUploadMinimalUi && (
              <p className={`text-xs leading-relaxed ${theme.textMuted}`}>
                Your selection was <strong className={theme.text}>{folderSummary.totalFiles}</strong> file
                {folderSummary.totalFiles === 1 ? "" : "s"}
                {folderSummary.nestedCount > 0
                  ? ` across ${folderSummary.nestedCount} subfolder path(s).`
                  : " with no nested subfolders."}
              </p>
            )}

            {result.uploaded?.length > 0 && (
              <div className={`rounded-xl border p-4 ${theme.success}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  {activeUploadTab === "metrocount" ? "Saved to database" : "Uploaded file types"}
                </p>
                <ul className="space-y-2.5">
                  {uploadedTypeRows.map((row) => (
                    <li
                      key={row.ext}
                      className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${
                        d ? "border-emerald-800/40 bg-[#0a1525]/50" : "border-emerald-200/80 bg-white/60"
                      }`}
                    >
                      <span className="flex-shrink-0 text-emerald-500 mt-0.5" title="Uploaded" aria-label="Uploaded">
                        <CheckUploadedIcon />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={`font-mono text-sm break-all ${theme.text}`}>
                          {row.ext} <span className="tabular-nums">({row.count})</span> uploaded
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeUploadTab === "metrocount" && Array.isArray(result.dbRows) && result.dbRows.length > 0 && (
              <div className={`rounded-xl border p-4 ${theme.cardInner}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">MetroCount DB status</p>
                <ul className="space-y-2 max-h-64 overflow-y-auto">
                  {result.dbRows.map((row, i) => (
                    <li key={`${row.fileName}-${i}`} className={`rounded-lg border px-3 py-2 ${theme.cardInner}`}>
                      <div className="flex items-center gap-2">
                        <p className={`font-mono text-xs break-all flex-1 ${theme.text}`}>{row.fileName}</p>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${theme.textSub}`}>
                          {kindBadgeLabel(row.kind)}
                        </span>
                      </div>
                      <p className={`text-xs mt-1 ${theme.textSub}`}>
                        {row.db_saved
                          ? `saved (${row.inserted_count} rows, ${row.kind})`
                          : row.duplicate_skipped
                            ? "duplicate skipped"
                            : "not saved"}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.skipped?.length > 0 && (
              <div className={`rounded-xl border p-4 ${theme.warning}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">Skipped (validation)</p>
                <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
                  {result.skipped.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {(result.errorItems?.length ?? 0) > 0 && (
              <div className={`rounded-xl border p-4 ${theme.errBox}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-1">Could not upload</p>
                <p className={`text-xs mb-3 leading-relaxed ${theme.textSub}`}>
                  These files did not finish. You can try again without re-selecting the folder.
                </p>
                <ul className="space-y-3 max-h-64 overflow-y-auto">
                  {result.errorItems.map((item, i) => (
                    <li
                      key={`${item.path}-${i}`}
                      className={`rounded-lg border px-3 py-2.5 ${
                        d ? "border-red-900/40 bg-[#0a1525]/40" : "border-red-200/80 bg-white/50"
                      }`}
                    >
                      <p className={`font-mono text-[11px] break-all mb-1 ${theme.textMuted}`}>{item.path}</p>
                      <p className={`text-sm leading-snug ${theme.text}`}>{item.summary}</p>
                      {item.technical ? (
                        <details className={`mt-2 text-xs ${theme.textMuted}`}>
                          <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                            Technical details (for support)
                          </summary>
                          <pre
                            className={`mt-1.5 whitespace-pre-wrap break-all rounded border p-2 font-mono text-[11px] ${
                              d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                            }`}
                          >
                            {item.technical}
                          </pre>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {retryQueue.length > 0 ? (
                  <button
                    type="button"
                    disabled={!canRetryFailed}
                    onClick={onRetryFailed}
                    className={`mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-sm transition-all duration-200 ${
                      canRetryFailed ? theme.btn : theme.btnDisabled
                    }`}
                  >
                    {loading ? (
                      <>
                        <Spinner size={15} />
                        Retrying…
                      </>
                    ) : (
                      `Retry failed files (${retryQueue.length})`
                    )}
                  </button>
                ) : null}
              </div>
            )}

          </section>
        )}
      </main>
    </div>
  );
}
