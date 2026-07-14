import { formatUploadCountdown, METROCOUNT_NETWORK_WAIT_TIMEOUT_MS } from "../lib/uploadTimeouts.js";

export default function McUploadProgressPanel({
  u,
  uploadPct,
  uploadPhaseProgress,
  uploadProgressLabel,
  useSegmentedUploadProgress,
}) {
  const showNetwork = u.isMetrocountUpload && u.metrocountNetworkIssueActive;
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
              {u.metrocountNetworkRetryReady ? (
                "Wait complete — you can retry now."
              ) : (
                <>
                  Retry available in{" "}
                  <span className="font-bold">
                    {formatUploadCountdown(
                      u.metrocountNetworkWaitRemainingMs ?? METROCOUNT_NETWORK_WAIT_TIMEOUT_MS,
                    )}
                  </span>
                </>
              )}
            </p>
          </div>
          {u.metrocountNetworkRetryReady ? (
            <button
              type="button"
              onClick={u.onRetryMetrocountAfterNetworkTimeout}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                u.d
                  ? "border-amber-400/70 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30"
                  : "border-amber-400 bg-amber-100 text-amber-800 hover:bg-amber-200"
              }`}
            >
              Retry MetroCount upload
            </button>
          ) : null}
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
                { key: "reading", label: u.isBtUpload ? "Upload" : "Read", pct: uploadPhaseProgress.reading },
                { key: "parsing", label: "Parse", pct: uploadPhaseProgress.parsing },
                { key: "writing", label: "DB", pct: uploadPhaseProgress.writing },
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
