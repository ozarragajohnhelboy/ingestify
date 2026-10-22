import { rawUploadNetworkPanelActive } from "../lib/networkRetry.js";

function networkRetryActive(u) {
  return rawUploadNetworkPanelActive(u);
}

export default function McUploadProgressPanel({
  u,
  uploadPct,
  uploadPhaseProgress,
  uploadProgressLabel,
  useSegmentedUploadProgress,
}) {
  const showNetwork = networkRetryActive(u);
  const showProgress = Boolean(u.uploadProgress?.total > 0);

  if (!showNetwork && !showProgress) return null;

  return (
    <div
      className={`space-y-1.5 ${
        useSegmentedUploadProgress
          ? `mc-upload-progress ${u.d ? "mc-upload-progress--dark" : "mc-upload-progress--light"}`
          : ""
      }`}
    >
      {showNetwork ? (
        <div className="space-y-2">
          <div
            className={`rounded-md border px-2.5 py-2 text-xs font-medium ${
              u.d
                ? "border-amber-500/70 bg-amber-900/35 text-amber-100"
                : "border-amber-300 bg-amber-50 text-amber-800"
            }`}
          >
            <p>Network issue encountered.</p>
            <p className={`mt-1 tabular-nums ${u.d ? "text-amber-200/90" : "text-amber-700"}`}>
              {u.uploadWaitingForReconnect
                ? u.isTrjUpload
                  ? "Process is disabled until your internet connection is restored. Reconnect, then process again."
                  : "Upload is disabled until your internet connection is restored. Reconnect, then upload again."
                : u.isTrjUpload
                  ? "Connection restored. You can process again."
                  : "Connection restored. You can upload again."}
            </p>
          </div>
        </div>
      ) : null}

      {showProgress ? (
        <>
          <div className={`flex justify-between text-xs font-medium ${u.theme.textSub}`}>
            <span>{useSegmentedUploadProgress ? uploadProgressLabel : "Upload to DB"}</span>
            <span
              className={`tabular-nums ${
                useSegmentedUploadProgress ? "mc-upload-progress__value" : "text-blue-400"
              }`}
            >
              {uploadPct.toFixed(1)}%
            </span>
          </div>
          {useSegmentedUploadProgress ? (
            <div
              className="mc-upload-progress__segments"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(uploadPct)}
              aria-label={uploadProgressLabel}
            >
              {[
                ...(u.isBtUpload
                  ? [
                      { key: "reading", label: "Upload", pct: uploadPhaseProgress.reading },
                      { key: "parsing", label: "Parse", pct: uploadPhaseProgress.parsing },
                      { key: "writing", label: "DB", pct: uploadPhaseProgress.writing },
                    ]
                  : [
                      { key: "reading", label: "Read", pct: uploadPhaseProgress.reading },
                      { key: "parsing", label: "Parse", pct: uploadPhaseProgress.parsing },
                      { key: "writing", label: "DB", pct: uploadPhaseProgress.writing },
                    ]),
              ].map((segment) => (
                <div
                  key={segment.key}
                  className={`mc-upload-progress__segment ${
                    u.uploadProgress?.activePhase === segment.key ? "is-active" : ""
                  }`}
                >
                  <span className="mc-upload-progress__segment-label">{segment.label}</span>
                  <div className="mc-upload-progress__segment-track">
                    <div
                      className="mc-upload-progress__segment-fill"
                      style={{ width: `${Math.max(0, Math.min(100, segment.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div
              className={`h-2.5 rounded-full overflow-hidden ${u.d ? "bg-[#1e3052]" : "bg-slate-200"}`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(uploadPct)}
            >
              <div
                className="h-full bg-blue-500 transition-[width] duration-300 ease-out"
                style={{ width: `${uploadPct}%` }}
              />
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
