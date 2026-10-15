import { useRef, useState } from "react";
import { Spinner } from "./icons.jsx";
import SourceChoiceModal from "./SourceChoiceModal.jsx";
import {
  collectFilesFromDirectoryHandle,
  collectPlannedDrop,
  fileItemsFromFileList,
  folderReadErrorMessage,
  planDataTransfer,
} from "../lib/folderPicker.js";
import { routeHomeUpload } from "../lib/homeUploadRouter.js";
import { yieldToMain } from "../lib/yieldToMain.js";

const PICK_AREA =
  "w-full rounded-2xl border-2 border-dashed min-h-[240px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors";

export default function HomeUploadPage({ d, theme, onCloudSelect, onLocalRouted }) {
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  const closeSourceModal = () => {
    setSourceModalOpen(false);
  };

  const runRouting = async (items) => {
    setBusy(true);
    setStatus("Classifying files…");
    setError("");
    try {
      const routed = await routeHomeUpload(items);
      if (!routed.ok) {
        setError(routed.message);
        return;
      }
      onLocalRouted(routed);
    } catch (err) {
      setError(folderReadErrorMessage(err, "Could not classify the selected files."));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const startReading = async () => {
    setBusy(true);
    setError("");
    setStatus("Reading folder…");
    await yieldToMain();
  };

  const noteReadProgress = ({ done }) => {
    if (!done) return;
    setStatus(`Reading folder… ${done.toLocaleString()} files`);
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
    await startReading();
    try {
      const items = await fileItemsFromFileList(list, noteReadProgress);
      await runRouting(items);
    } catch (err) {
      setError(folderReadErrorMessage(err, "Could not read the selected folder."));
      setBusy(false);
      setStatus("");
    }
  };

  const onDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (busy) return;

    const dropPlan = planDataTransfer(e.dataTransfer);
    setBusy(true);
    setError("");
    setStatus("Reading folder…");
    await yieldToMain();

    try {
      const allItems = await collectPlannedDrop(dropPlan, {
        onProgress: noteReadProgress,
      });
      if (!allItems.length) {
        setError("No files or folders detected in the drop.");
        setBusy(false);
        setStatus("");
        return;
      }
      await runRouting(allItems);
    } catch (err) {
      setError(folderReadErrorMessage(err, "Could not read the dropped files or folders."));
      setBusy(false);
      setStatus("");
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
        await startReading();
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, `${dirHandle.name}/`, {
          onProgress: noteReadProgress,
        });
        if (!items.length) {
          setError(`The selected folder "${dirHandle.name}" is empty.`);
          setBusy(false);
          setStatus("");
          return;
        }
        await runRouting(items);
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
        setError(folderReadErrorMessage(err, "Could not open folder."));
        setBusy(false);
        setStatus("");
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
            <p className={`text-sm ${theme.textSub}`}>{status || "Classifying files…"}</p>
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
