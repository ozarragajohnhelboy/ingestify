import { useCallback, useMemo, useState } from "react";
import { buildBtFileTree, isBtFileTreeFlat } from "../lib/btFileTree.js";

/** Thin outline chevron like VS Code Explorer (`>` rotates when open). */
function ChevronIcon({ open, className }) {
  return (
    <svg
      className={`${className} transition-transform duration-100 ${open ? "rotate-90" : ""}`}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

/** VS Code “Collapse Folders in Explorer” — stacked panels with a minus. */
function CollapseAllIcon({ className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3.5" y="5.5" width="8" height="7" rx="0.8" />
      <path d="M5.5 3.5h7a1 1 0 0 1 1 1V11" />
      <path d="M5.5 9h4" />
    </svg>
  );
}

function FolderIcon({ open, className }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      {open ? (
        <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h3.1l1 1.2h5.9a1 1 0 0 1 1 1v.8H3.4a1 1 0 0 0-.98.8L1.5 11.5V3.5Z" />
      ) : (
        <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h3.1l1 1.2h5.9a1 1 0 0 1 1 1v7.3a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V3.5Z" />
      )}
    </svg>
  );
}

function FileIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <path d="M4 1.5h5.2L12.5 4.8V14a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5Z" />
      <path d="M9 1.5V5h3.5" />
    </svg>
  );
}

function ExplorerLoadingSpinner({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" aria-hidden>
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

/** Full upload path (GCS object_name) for sidebar tooltips. */
function uploadDisplayPath(files, index) {
  const file = files?.[index];
  if (!file) return "";
  const path = String(file.object_name ?? file.file_name ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  return path || String(file.file_name ?? "").trim();
}

function collectFolderPaths(nodes, parentPath = "", out = []) {
  for (const node of nodes || []) {
    if (node.type !== "folder") continue;
    const path = parentPath ? `${parentPath}/${node.name}` : node.name;
    out.push(path);
    collectFolderPaths(node.children, path, out);
  }
  return out;
}

function FolderRow({ name, depth, open, onToggle, d }) {
  return (
    <div
      style={{ paddingLeft: `${depth * 12 + 4}px` }}
      className={`group flex w-full items-center gap-0.5 rounded-md pr-1 ${
        d ? "hover:bg-[#1e3052]/60" : "hover:bg-slate-200/70"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
        title={open ? "Collapse" : "Expand"}
        className={`flex h-6 w-5 shrink-0 items-center justify-center rounded transition-colors ${
          d
            ? "text-slate-400 hover:bg-[#1e3052] hover:text-slate-200"
            : "text-slate-500 hover:bg-slate-300/60 hover:text-slate-800"
        }`}
      >
        <ChevronIcon open={open} className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onToggle}
        className={`flex min-w-0 flex-1 items-center gap-1 truncate py-1 pr-2 text-left text-[12px] font-semibold transition-colors ${
          d ? "text-slate-300" : "text-slate-600"
        }`}
      >
        <FolderIcon open={open} className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span className="truncate">{name}</span>
      </button>
    </div>
  );
}

function FileRow({ name, fullPath, depth, selected, onSelect, d }) {
  const hoverTitle = fullPath || name;
  return (
    <button
      type="button"
      onClick={onSelect}
      title={hoverTitle}
      aria-label={hoverTitle !== name ? `${name}, ${hoverTitle}` : name}
      aria-current={selected ? "true" : undefined}
      style={{ paddingLeft: `${depth * 12 + 4 + 20}px` }}
      className={`flex w-full items-center gap-1.5 truncate rounded-md py-1 pr-2 text-left text-[12px] transition-colors ${
        selected
          ? d
            ? "bg-blue-600/30 text-blue-200 font-semibold"
            : "bg-blue-100 text-blue-800 font-semibold"
          : d
            ? "text-slate-400 hover:bg-[#1e3052]/60 hover:text-slate-200"
            : "text-slate-600 hover:bg-slate-200/70"
      }`}
    >
      <FileIcon className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
      <span className="truncate">{name}</span>
    </button>
  );
}

function TreeNodes({
  nodes,
  depth,
  parentPath,
  collapsed,
  onToggleFolder,
  selectedIndex,
  onSelect,
  d,
  files,
}) {
  return nodes.map((node) => {
    if (node.type === "file") {
      return (
        <FileRow
          key={`f-${node.index}`}
          name={node.name}
          fullPath={uploadDisplayPath(files, node.index)}
          depth={depth}
          selected={node.index === selectedIndex}
          onSelect={() => onSelect(node.index)}
          d={d}
        />
      );
    }
    const path = parentPath ? `${parentPath}/${node.name}` : node.name;
    const open = !collapsed.has(path);
    return (
      <div key={`d-${path}`}>
        <FolderRow name={node.name} depth={depth} open={open} onToggle={() => onToggleFolder(path)} d={d} />
        {open ? (
          <TreeNodes
            nodes={node.children}
            depth={depth + 1}
            parentPath={path}
            collapsed={collapsed}
            onToggleFolder={onToggleFolder}
            selectedIndex={selectedIndex}
            onSelect={onSelect}
            d={d}
            files={files}
          />
        ) : null}
      </div>
    );
  });
}

/**
 * Folder tree for BT Data Visual.
 * Chevrons match VS Code Explorer (thin `>`). Header has Collapse All.
 */
export function BtFileExplorerTree({
  files,
  selectedIndex,
  onSelect,
  open,
  onToggle,
  projectId,
  d,
  variant = "app",
  hideBurger = false,
  loading = false,
  loadingPercent = 0,
}) {
  const tree = useMemo(() => buildBtFileTree(files, { projectId }), [files, projectId]);
  const flat = useMemo(() => isBtFileTreeFlat(tree), [tree]);
  const allFolderPaths = useMemo(() => collectFolderPaths(tree.children), [tree]);
  const [collapsed, setCollapsed] = useState(() => new Set());

  const toggleFolder = useCallback((path) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const collapseAll = useCallback(() => {
    setCollapsed(new Set(allFolderPaths));
  }, [allFolderPaths]);

  if (!open) return null;
  if (!loading && !files?.length) return null;

  const loadPct = Math.max(0, Math.min(100, Math.round(Number(loadingPercent) || 0)));
  const isApp = variant === "app";

  return (
    <aside
      className={`flex h-full w-full flex-col ${
        isApp
          ? d
            ? "border-r border-[#1e3052] bg-[#081020]"
            : "border-r border-[#c5d0de] bg-[#eef2f8]"
          : d
            ? "w-[260px] shrink-0 border-r border-[#1e3052] bg-[#081020]"
            : "w-[260px] shrink-0 border-r border-[#c5d0de] bg-[#eef2f8]"
      }`}
    >
      <div
        className={`flex h-14 shrink-0 items-center gap-2 border-b px-2.5 ${
          hideBurger ? "pl-12" : ""
        } ${d ? "border-[#1e3052]" : "border-[#c5d0de]"}`}
      >
        {!hideBurger ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-label="Hide file explorer"
            title="Hide file explorer"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              d
                ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60 hover:text-white"
                : "border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <line x1="4" y1="7" x2="20" y2="7" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17" x2="20" y2="17" />
            </svg>
          </button>
        ) : null}
        <p
          className={`min-w-0 flex-1 truncate text-[10px] font-bold uppercase tracking-wider ${
            d ? "text-slate-500" : "text-slate-400"
          }`}
        >
          {loading ? "Uploaded folder" : flat ? `Uploaded files (${files.length})` : "Uploaded folder"}
        </p>
        {!loading ? (
          <button
            type="button"
            onClick={collapseAll}
            aria-label="Collapse all folders"
            title="Collapse Folders in Explorer"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors ${
              d
                ? "text-slate-400 hover:bg-[#1e3052] hover:text-slate-200"
                : "text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            }`}
          >
            <CollapseAllIcon className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      <div
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-2 pt-1 themed-scroll ${
          d ? "themed-scroll--dark" : "themed-scroll--light"
        }`}
      >
        {loading ? (
          <div
            className={`flex flex-col items-center justify-center gap-2 px-3 py-10 text-center ${
              d ? "text-slate-400" : "text-slate-500"
            }`}
            role="status"
            aria-live="polite"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={loadPct}
            aria-label={`Loading uploaded files, ${loadPct} percent`}
          >
            <ExplorerLoadingSpinner className="h-6 w-6 animate-spin" />
            <p className="text-[11px] font-medium tabular-nums">Loading files… {loadPct}%</p>
            <div
              className={`mt-1 h-1.5 w-full max-w-[140px] overflow-hidden rounded-full ${
                d ? "bg-[#1e3052]" : "bg-slate-200"
              }`}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                  d ? "bg-blue-400" : "bg-blue-500"
                }`}
                style={{ width: `${loadPct}%` }}
              />
            </div>
          </div>
        ) : (
          <TreeNodes
            nodes={tree.children}
            depth={0}
            parentPath=""
            collapsed={collapsed}
            onToggleFolder={toggleFolder}
            selectedIndex={selectedIndex}
            onSelect={onSelect}
            d={d}
            files={files}
          />
        )}
      </div>
    </aside>
  );
}
