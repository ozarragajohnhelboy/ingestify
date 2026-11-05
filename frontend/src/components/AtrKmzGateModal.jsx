import { useCallback, useRef, useState } from "react";
import { pickAtrKmz } from "../lib/btFlowCompareLaunch.js";

function applyDroppedFile(event, busy, onPick) {
  event.preventDefault();
  event.stopPropagation();
  if (busy) return;
  const dropped = event.dataTransfer?.files?.[0] || null;
  if (dropped) onPick(dropped);
}

/**
 * ATR study: All Flow asks for the ATR KMZ first. Click or drag the file, then upload.
 */
export function AtrKmzGateModal({
  busy = false,
  status = "",
  projectId = "",
  onFile,
  onSkip,
  onPick,
  theme,
  d,
}) {
  const inputRef = useRef(null);
  const dragDepthRef = useRef(0);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  /** null = show the parent upload result. A string (maybe empty) is this pick. */
  const [pickError, setPickError] = useState(null);
  const project = String(projectId || "").trim();
  const btnGhost = d
    ? "border-[#1e3052] text-slate-200 hover:bg-[#0a1525]/60"
    : "border-slate-300 text-slate-700 hover:bg-slate-50";
  const dropTone = dragging
    ? d
      ? "border-violet-500 bg-violet-950/30"
      : "border-violet-400 bg-violet-50"
    : d
      ? "border-[#1e3052] hover:border-violet-500/60"
      : "border-slate-300 hover:border-violet-400";

  const pickFile = useCallback((picked) => {
    if (!picked || busy) return;
    setFile(picked);
    const result = pickAtrKmz(picked, projectId, true);
    setPickError(result.error || "");
    onPick?.(picked);
  }, [busy, projectId, onPick]);

  const onDragEnter = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragging(true);
  }, []);

  const onDragLeave = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }, []);

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const onDrop = useCallback((event) => {
    dragDepthRef.current = 0;
    setDragging(false);
    applyDroppedFile(event, busy, pickFile);
  }, [busy, pickFile]);

  const notice = pickError == null ? status : pickError;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      role="presentation"
    >
      <div
        className={`w-full max-w-md space-y-4 rounded-2xl border p-6 shadow-2xl ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="atr-kmz-gate-title"
      >
        <div>
          <h2 id="atr-kmz-gate-title" className={`text-base font-bold ${theme.text}`}>
            Upload the ATR KMZ
          </h2>
          <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
            Please upload the ATR KMZ file with the same Project ID.
          </p>
        </div>
        <div
          role="button"
          tabIndex={busy ? -1 : 0}
          onClick={() => !busy && inputRef.current?.click()}
          onKeyDown={(event) => {
            if (busy) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragEnter={onDragEnter}
          onDragLeave={onDragLeave}
          onDragOver={onDragOver}
          onDrop={onDrop}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${dropTone} ${
            busy ? "pointer-events-none opacity-50" : ""
          }`}
        >
          <span className={`text-sm font-semibold ${theme.text}`}>
            {file ? file.name : "Drop KMZ here, or click to browse"}
          </span>
          <span className={`text-xs ${theme.textSub}`}>
            .kmz / .kml · same project ID required{project ? ` — ${project}` : ""}
          </span>
          <input
            ref={inputRef}
            type="file"
            accept=".kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml"
            className="hidden"
            disabled={busy}
            onChange={(event) => {
              pickFile(event.target.files?.[0] || null);
              event.target.value = "";
            }}
          />
        </div>
        {notice ? (
          <p role="status" className={`text-xs leading-snug ${theme.textSub}`}>{notice}</p>
        ) : null}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onSkip}
            disabled={busy}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${btnGhost}`}
          >
            Not now
          </button>
          <button
            type="button"
            onClick={() => {
              if (!file || pickError) return;
              onFile?.(file);
            }}
            disabled={busy || !file || Boolean(pickError)}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors ${
              busy || !file || pickError ? theme.btnDisabled : theme.btn
            }`}
          >
            {busy ? "Uploading…" : "Upload ATR KMZ"}
          </button>
        </div>
      </div>
    </div>
  );
}
