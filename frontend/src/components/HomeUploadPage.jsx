import { useRef, useState } from "react";
import SegmentedTabs from "./SegmentedTabs.jsx";
import { Spinner } from "./icons.jsx";
import { collectFilesFromDropDirectory } from "../lib/folderPicker.js";
import { routeHomeUpload } from "../lib/homeUploadRouter.js";

const PICK_AREA =
  "w-full rounded-2xl border-2 border-dashed min-h-[240px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors cursor-pointer";

export default function HomeUploadPage({ d, theme, onCloudSelect, onLocalRouted }) {
  const [source, setSource] = useState("local");
  const [pickMode, setPickMode] = useState("folder");
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const folderInputRef = useRef(null);
  const fileInputRef = useRef(null);

  const handleCloud = () => {
    setError("");
    onCloudSelect();
  };

  const runRouting = async (items) => {
    setBusy(true);
    setError("");
    try {
      const routed = await routeHomeUpload(items);
      if (!routed.ok) {
        setError(routed.message);
        return;
      }
      onLocalRouted(routed);
    } catch (err) {
      setError(err?.message || "Could not classify the selected files.");
    } finally {
      setBusy(false);
    }
  };

  const onPickFolder = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    // onChange fires for an empty folder; cancel usually skips onChange entirely.
    if (!list.length) {
      setError("The selected folder is empty.");
      return;
    }
    const items = list.map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    await runRouting(items);
  };

  const onPickFiles = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) return;
    const items = list.map((file) => ({ file, relativePath: file.name }));
    await runRouting(items);
  };

  const onDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (source !== "local" || busy) return;

    const dtItems = [...e.dataTransfer.items];
    if (pickMode === "files") {
      const files = dtItems
        .map((dt) => (typeof dt.getAsFile === "function" ? dt.getAsFile() : null))
        .filter(Boolean);
      if (!files.length) {
        setError("No files detected in the drop.");
        return;
      }
      await runRouting(files.map((file) => ({ file, relativePath: file.name })));
      return;
    }

    const dirEntries = [];
    for (const dtItem of dtItems) {
      const entry = typeof dtItem.webkitGetAsEntry === "function" ? dtItem.webkitGetAsEntry() : null;
      if (entry?.isDirectory) dirEntries.push(entry);
    }
    if (!dirEntries.length) {
      setError("Drop a folder here, or switch to File selection.");
      return;
    }

    const allItems = [];
    for (const dirEntry of dirEntries) {
      const collected = await collectFilesFromDropDirectory(dirEntry, `${dirEntry.name}/`);
      allItems.push(...collected);
    }
    if (!allItems.length) {
      const name = dirEntries[0]?.name;
      setError(
        name
          ? `The selected folder "${name}" is empty.`
          : "The selected folder is empty.",
      );
      return;
    }
    await runRouting(allItems);
  };

  const openPicker = () => {
    setError("");
    if (pickMode === "files") fileInputRef.current?.click();
    else folderInputRef.current?.click();
  };

  return (
    <section className={`rounded-2xl border p-6 space-y-5 ${theme.card}`}>
      <div>
        <h1 className={`text-xl font-bold ${theme.text}`}>Raw Files Upload</h1>
        <p className={`mt-1 text-sm ${theme.textSub}`}>
          Pick Local or Cloud. Files are classified and opened in the matching workflow for configuration.
        </p>
      </div>

      <SegmentedTabs
        tabs={[
          { id: "local", label: "Local", title: "Select files or folders from this device" },
          { id: "cloud", label: "Cloud", title: "Browse GCS folders for TRJ sources" },
        ]}
        activeId={source}
        onChange={(id) => {
          setSource(id);
          setError("");
          if (id === "cloud") handleCloud();
        }}
        d={d}
      />

      {source === "local" ? (
        <>
          <div className="flex flex-wrap gap-2">
            {["folder", "files"].map((mode) => {
              const active = pickMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPickMode(mode)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? d
                        ? "border-blue-500/60 bg-blue-950/40 text-blue-200"
                        : "border-blue-400 bg-blue-50 text-blue-700"
                      : d
                        ? "border-[#1e3052] text-slate-400 hover:border-blue-500/40"
                        : "border-slate-300 text-slate-600 hover:border-slate-400"
                  }`}
                >
                  {mode === "folder" ? "Folder" : "File(s)"}
                </button>
              );
            })}
          </div>

          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            webkitdirectory=""
            directory=""
            onChange={onPickFolder}
          />
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={onPickFiles} />

          <button
            type="button"
            onClick={openPicker}
            disabled={busy}
            className={`${PICK_AREA} ${
              dragActive
                ? d
                  ? "border-blue-500 bg-blue-950/35"
                  : "border-blue-500 bg-blue-50"
                : d
                  ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
                  : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
            } ${busy ? "opacity-70 cursor-wait" : ""}`}
            onDragEnter={(ev) => {
              ev.preventDefault();
              setDragActive(true);
            }}
            onDragOver={(ev) => {
              ev.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(ev) => {
              ev.preventDefault();
              const next = ev.relatedTarget;
              if (next instanceof Node && ev.currentTarget.contains(next)) return;
              setDragActive(false);
            }}
            onDrop={onDrop}
          >
            {busy ? (
              <>
                <Spinner size={24} />
                <p className={`text-sm ${theme.textSub}`}>Classifying files…</p>
              </>
            ) : (
              <>
                <p className={`text-base font-bold ${theme.text}`}>
                  {pickMode === "folder" ? "Select folder" : "Select file(s)"}
                </p>
                <p className={`text-sm max-w-md ${theme.textSub}`}>
                  Drop here or browse. BT files, tube-count .txt/.prn, and .trj folders are detected
                  automatically — one source type per selection.
                </p>
              </>
            )}
          </button>
        </>
      ) : (
        <p className={`text-sm ${theme.textSub}`}>Opening cloud TRJ folder browser…</p>
      )}

      {error ? (
        <div className={`rounded-xl border px-4 py-3 text-sm ${theme.errBox}`}>{error}</div>
      ) : null}
    </section>
  );
}
