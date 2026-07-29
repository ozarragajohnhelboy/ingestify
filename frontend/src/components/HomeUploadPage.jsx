import { useRef, useState } from "react";
import { Spinner } from "./icons.jsx";
import {
  collectFilesFromDirectoryHandle,
  collectItemsFromDataTransfer,
} from "../lib/folderPicker.js";
import { routeHomeUpload } from "../lib/homeUploadRouter.js";

const PICK_AREA =
  "w-full rounded-2xl border-2 border-dashed min-h-[240px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors";

function SourceChoiceModal({ d, theme, onLocalFiles, onLocalFolder, onCloud, onCancel }) {
  const choiceCard = d
    ? "border-[#1e3052] bg-[#081020] hover:border-blue-500/70 hover:bg-blue-950/35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
    : "border-[#c5d0de] bg-[#eef2f8] hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500";
  const iconWrap = d ? "bg-blue-500/15 text-blue-300" : "bg-blue-100 text-blue-700";
  const cancelBtn = d
    ? "border-red-500/55 bg-red-950/35 text-red-200 hover:bg-red-900/50 hover:border-red-400/80"
    : "border-red-300 bg-red-50 text-red-700 hover:bg-red-100 hover:border-red-400";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-5 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-choice-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1.5">
          <h2 id="source-choice-title" className={`text-base font-bold ${theme.text}`}>
            Choose upload source
          </h2>
          <p className={`text-sm leading-relaxed ${theme.textSub}`}>
          Select Local files/folder for manual counts, CSV, TXT, PRN, or local TRJ files. Use Cloud for TRJ sources stored in GCS.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={onLocalFiles}
            title="Open the file picker"
            className={`rounded-xl border px-4 py-3.5 text-left transition-all duration-150 ${choiceCard}`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconWrap}`}
                aria-hidden
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14 3v5h5" />
                </svg>
              </span>
              <span>
                <span className={`block text-sm font-bold ${theme.text}`}>Local files</span>
                <span className={`mt-0.5 block text-xs leading-snug ${theme.textMuted}`}>
                  Pick one or more files from this PC
                </span>
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={onLocalFolder}
            title="Open the folder picker"
            className={`rounded-xl border px-4 py-3.5 text-left transition-all duration-150 ${choiceCard}`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconWrap}`}
                aria-hidden
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 7.5A1.5 1.5 0 014.5 6h4.379a1.5 1.5 0 011.06.44l1.122 1.12A1.5 1.5 0 0012.122 8H19.5A1.5 1.5 0 0121 9.5v7A1.5 1.5 0 0119.5 18h-15A1.5 1.5 0 013 16.5v-9z" />
                </svg>
              </span>
              <span>
                <span className={`block text-sm font-bold ${theme.text}`}>Local folder</span>
                <span className={`mt-0.5 block text-xs leading-snug ${theme.textMuted}`}>
                  Pick a folder from this PC
                </span>
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={onCloud}
            title="Browse GCS folders for TRJ sources"
            className={`rounded-xl border px-4 py-3.5 text-left transition-all duration-150 ${choiceCard}`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconWrap}`}
                aria-hidden
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6.5 17.5a4 4 0 01.3-7.99 5.5 5.5 0 0110.55-1.4A3.75 3.75 0 0118.5 17.5h-12z" />
                </svg>
              </span>
              <span>
                <span className={`block text-sm font-bold ${theme.text}`}>Cloud</span>
                <span className={`mt-0.5 block text-xs leading-snug ${theme.textMuted}`}>
                  Browse GCS folders for TRJ sources
                </span>
              </span>
            </div>
          </button>
        </div>

        <div className={`border-t pt-4 ${theme.divider}`}>
          <button
            type="button"
            onClick={onCancel}
            className={`w-full rounded-xl border px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${cancelBtn}`}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export default function HomeUploadPage({ d, theme, onCloudSelect, onLocalRouted }) {
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  const closeSourceModal = () => {
    setSourceModalOpen(false);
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

  const onPickFiles = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) return;
    const items = list.map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    await runRouting(items);
  };

  const onPickFolder = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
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

  const onDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (busy) return;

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
    closeSourceModal();
    window.setTimeout(() => fileInputRef.current?.click(), 0);
  };

  const openFolderPicker = async () => {
    if (busy) return;
    setError("");
    closeSourceModal();
    await new Promise((resolve) => window.setTimeout(resolve, 0));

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

  const handleCloud = () => {
    setError("");
    closeSourceModal();
    onCloudSelect();
  };

  const openSourceModal = () => {
    if (busy) return;
    setError("");
    setSourceModalOpen(true);
  };

  return (
    <section className={`rounded-2xl border p-6 space-y-5 ${theme.card}`}>
      <div>
        <h1 className={`text-xl font-bold ${theme.text}`}>Raw Files Upload</h1>
        <p className={`mt-1 text-sm ${theme.textSub}`}>
          Click the upload area to choose a source, or drop files and folders to classify
          automatically.
        </p>
      </div>

      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={onPickFiles} />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        webkitdirectory=""
        directory=""
        onChange={onPickFolder}
      />

      <div
        role="button"
        tabIndex={busy ? -1 : 0}
        aria-label="Choose upload source"
        className={`${PICK_AREA} cursor-pointer ${
          dragActive
            ? d
              ? "border-blue-500 bg-blue-950/35"
              : "border-blue-500 bg-blue-50"
            : d
              ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
              : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
        } ${busy ? "opacity-70 cursor-wait" : ""}`}
        onClick={openSourceModal}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            openSourceModal();
          }
        }}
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
              Click here to choose a source, or drop files to classify automatically.
            </p>
          </>
        )}
      </div>

      {error ? (
        <div className={`rounded-xl border px-4 py-3 text-sm ${theme.errBox}`}>{error}</div>
      ) : null}

      {sourceModalOpen ? (
        <SourceChoiceModal
          d={d}
          theme={theme}
          onLocalFiles={openFilePicker}
          onLocalFolder={() => void openFolderPicker()}
          onCloud={handleCloud}
          onCancel={closeSourceModal}
        />
      ) : null}
    </section>
  );
}
