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
import {
  PICK_PROGRESS_PAINT_EVERY,
  createPickProgressReporter,
  formatFilesProcessedLabel,
  yieldForPaint,
} from "../lib/pickProgress.js";

const PICK_AREA =
  "w-full rounded-2xl border-2 border-dashed min-h-[240px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors";

export default function HomeUploadPage({ d, theme, onCloudSelect, onLocalRouted }) {
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [filesProcessed, setFilesProcessed] = useState(0);
  const [error, setError] = useState("");
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  const closeSourceModal = () => {
    setSourceModalOpen(false);
  };

  const beginPick = () => {
    setBusy(true);
    setFilesProcessed(0);
    setStatus("Reading folder…");
    setError("");
  };

  const runRouting = async (items) => {
    setBusy(true);
    setStatus("Classifying files…");
    setFilesProcessed(items.length);
    setError("");
    await yieldForPaint();
    await yieldToMain();
    try {
      const routed = await routeHomeUpload(items);
      if (!routed.ok) {
        setError(routed.message);
        return;
      }
      await onLocalRouted(routed);
    } catch (err) {
      setError(folderReadErrorMessage(err, "Could not classify the selected files."));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const noteReadProgress = ({ done }) => {
    if (!done) return;
    setFilesProcessed(done);
    setStatus(`Reading folder… ${done.toLocaleString()} files`);
  };

  const itemsFromFileList = async (list) => {
    const items = [];
    for (let index = 0; index < list.length; index += 1) {
      const file = list[index];
      items.push({
        file,
        relativePath: file.webkitRelativePath || file.name,
      });
      const processed = index + 1;
      if (
        processed === 1
        || processed % PICK_PROGRESS_PAINT_EVERY === 0
        || processed === list.length
      ) {
        setFilesProcessed(processed);
        setStatus(`Reading folder… ${processed.toLocaleString()} files`);
        await yieldForPaint();
      }
    }
    return items;
  };

  const onPickFiles = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) return;
    beginPick();
    try {
      await runRouting(await itemsFromFileList(list));
    } catch (err) {
      setBusy(false);
      setStatus("");
      setError(folderReadErrorMessage(err, "Could not read the selected files."));
    }
  };

  const onPickFolder = async (e) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    if (!list.length) {
      setError("The selected folder is empty.");
      return;
    }
    beginPick();
    await yieldForPaint();
    await yieldToMain();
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
    beginPick();
    await yieldForPaint();
    await yieldToMain();

    try {
      const onFile = createPickProgressReporter((count) => {
        setFilesProcessed(count);
        setStatus(`Reading folder… ${count.toLocaleString()} files`);
      });
      const allItems = await collectPlannedDrop(dropPlan, {
        onFile,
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
        beginPick();
        await yieldForPaint();
        await yieldToMain();
        const onFile = createPickProgressReporter((count) => {
          setFilesProcessed(count);
          setStatus(`Reading folder… ${count.toLocaleString()} files`);
        });
        const { items } = await collectFilesFromDirectoryHandle(dirHandle, `${dirHandle.name}/`, {
          onFile,
          onProgress: noteReadProgress,
        });
        if (!items.length) {
          setBusy(false);
          setStatus("");
          setError(`The selected folder "${dirHandle.name}" is empty.`);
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
            <p className={`text-sm font-semibold ${theme.text}`} role="status" aria-live="polite">
              {formatFilesProcessedLabel(filesProcessed)}
            </p>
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
