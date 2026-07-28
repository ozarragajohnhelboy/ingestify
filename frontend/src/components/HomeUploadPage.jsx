import { useRef, useState } from "react";
import SegmentedTabs from "./SegmentedTabs.jsx";
import { Spinner } from "./icons.jsx";
import {
  collectFilesFromDirectoryHandle,
  collectItemsFromDataTransfer,
} from "../lib/folderPicker.js";
import { routeHomeUpload } from "../lib/homeUploadRouter.js";

const PICK_AREA =
  "w-full rounded-2xl border-2 border-dashed min-h-[240px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors";

const BROWSE_BTN =
  "rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors";

export default function HomeUploadPage({ d, theme, onCloudSelect, onLocalRouted }) {
  const [source, setSource] = useState("local");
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

    try {
      const allItems = await collectItemsFromDataTransfer(e.dataTransfer);
      if (!allItems.length) {
        setError("No files or folders detected in the drop.");
        return;
      }
      await runRouting(allItems);
    } catch (err) {
      setError(err?.message || "Could not read the dropped files or folders.");
    }
  };

  const openFilePicker = () => {
    if (busy) return;
    setError("");
    fileInputRef.current?.click();
  };

  const openFolderPicker = async () => {
    if (busy) return;
    setError("");
    if (typeof window.showDirectoryPicker === "function") {
      try {
        const dirHandle = await window.showDirectoryPicker();
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, `${dirHandle.name}/`);
        if (!items.length) {
          setError(`The selected folder "${dirHandle.name}" is empty.`);
          return;
        }
        await runRouting(items);
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
        setError(err?.message || "Could not open folder.");
        return;
      }
    }
    folderInputRef.current?.click();
  };

  return (
    <section className={`rounded-2xl border p-6 space-y-5 ${theme.card}`}>
      <div>
        <h1 className={`text-xl font-bold ${theme.text}`}>Raw Files Upload</h1>
        <p className={`mt-1 text-sm ${theme.textSub}`}>
          Use Local for BT manual counts, CSV, PRN, and TXT. Use Cloud for TRJ sources.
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

          <div
            className={`${PICK_AREA} ${
              dragActive
                ? d
                  ? "border-blue-500 bg-blue-950/35"
                  : "border-blue-500 bg-blue-50"
                : d
                  ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
                  : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
            } ${busy ? "opacity-70" : ""}`}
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
                <p className={`text-base font-bold ${theme.text}`}>Drop files or folders</p>
                <p className={`text-sm max-w-md ${theme.textSub}`}>
                  No need to choose a mode first — drop anything and we detect it. BT, tube-count,
                  and TRJ types are classified automatically (one source type per selection).
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={openFilePicker}
                    className={`${BROWSE_BTN} ${
                      d
                        ? "border-blue-500/60 bg-blue-950/40 text-blue-200 hover:border-blue-400"
                        : "border-blue-400 bg-blue-50 text-blue-700 hover:border-blue-500"
                    }`}
                  >
                    Browse files
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void openFolderPicker()}
                    className={`${BROWSE_BTN} ${
                      d
                        ? "border-[#1e3052] text-slate-300 hover:border-blue-500/40"
                        : "border-slate-300 text-slate-700 hover:border-slate-400"
                    }`}
                  >
                    Browse folder
                  </button>
                </div>
              </>
            )}
          </div>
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
