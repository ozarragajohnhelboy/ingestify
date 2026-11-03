import { useEffect, useRef, useState } from "react";
import { readAlgReportFile } from "../lib/algReportFile.js";

export default function AlgReportModal({ d, theme, onClose, onFileSelected }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [readingFile, setReadingFile] = useState(false);
  const [fileError, setFileError] = useState("");

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const processFile = async (nextFile) => {
    if (!nextFile) return;
    setFile(nextFile);
    setFileError("");
    setReadingFile(true);
    try {
      const reportData = await readAlgReportFile(nextFile);
      setReadingFile(false);
      onFileSelected?.(reportData);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Could not read the Excel file.");
      setReadingFile(false);
    }
  };

  const pickDroppedFile = (event) => {
    event.preventDefault();
    const nextFile = event.dataTransfer?.files?.[0];
    void processFile(nextFile);
  };

  const pickSelectedFile = (event) => {
    const nextFile = event.target.files?.[0] || null;
    void processFile(nextFile);
    event.target.value = "";
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="alg-report-modal-title"
        className={`w-full max-w-xl rounded-2xl border p-5 shadow-2xl sm:p-6 ${theme.card}`}
      >
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 id="alg-report-modal-title" className={`text-lg font-bold ${theme.text}`}>
              Upload ALG Report
            </h2>
            <p className={`mt-1 text-sm ${theme.textSub}`}>
              Choose an ALG report file to add.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ALG Report upload modal"
            className={`rounded-lg border px-2.5 py-1.5 text-lg leading-none transition-colors ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60 hover:text-white"
                : "border-slate-300 text-slate-600 hover:border-slate-400 hover:text-slate-900"
            }`}
          >
            ×
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".xls,.xlsx,.xlsm,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          onChange={pickSelectedFile}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => event.preventDefault()}
          onDrop={pickDroppedFile}
          disabled={readingFile}
          className={`flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors ${
            d
              ? "border-[#1e3052] hover:border-blue-500/60 hover:bg-[#0a1525]/40"
              : "border-slate-300 hover:border-blue-400 hover:bg-slate-50"
          }`}
        >
          <span className="text-3xl text-blue-400" aria-hidden="true">↑</span>
          <span className={`text-base font-bold ${theme.text}`}>
            {file ? "Selected file" : "Choose an ALG report file"}
          </span>
          <span className={`max-w-full break-all text-sm ${file ? theme.text : theme.textSub}`}>
            {readingFile ? "Reading TIME column dates…" : file?.name || "Click to browse or drag an Excel file here."}
          </span>
        </button>

        {fileError ? (
          <p role="alert" className={`mt-3 text-sm ${d ? "text-rose-300" : "text-rose-700"}`}>
            {fileError}
          </p>
        ) : null}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className={`rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Close
          </button>
        </div>
      </section>
    </div>
  );
}
