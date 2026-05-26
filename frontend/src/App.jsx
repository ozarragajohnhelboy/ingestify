import { Fragment, useEffect, useState } from "react";
import { BtDbValidationPanel, BtDbValidationTab } from "./components/BtDbValidation.jsx";
import { BtUploadReviewModal } from "./components/BtUploadReviewModal.jsx";
import { ConfirmUploadModal } from "./components/ConfirmUploadModal.jsx";
import { MoonIcon, Spinner, SunIcon } from "./components/icons.jsx";
import { UploadedFilesByType } from "./components/UploadedFilesByType.jsx";
import { useBtUpload } from "./hooks/useBtUpload.js";
import { UPLOAD_TABS } from "./lib/uploadConstants.js";
import { fetchAdUser, setCreatedByHeader } from "./api/ad.js";

function MetrocountExistingModal({ existingFiles, onConfirm, onCancel, d, theme }) {
  const preview = existingFiles.slice(0, 10);
  const remaining = Math.max(0, existingFiles.length - preview.length);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className={`text-base font-bold ${theme.text}`}>Existing MetroCount files detected</h2>
        <p className={`text-sm leading-relaxed ${theme.textSub}`}>
          The following filenames already exist in the database for the resolved project.
          Continuing will add a new version transaction for each file.
        </p>
        <ul className={`max-h-52 overflow-y-auto text-xs space-y-1.5 rounded-xl border p-3 ${theme.cardInner}`}>
          {preview.map((row, index) => (
            <li key={`${row.file_name}-${index}`} className={`font-mono break-all ${theme.text}`}>
              {row.file_name}
            </li>
          ))}
          {remaining > 0 ? (
            <li className={`${theme.textMuted}`}>and {remaining} more...</li>
          ) : null}
        </ul>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${theme.btn}`}
          >
            Continue upload
          </button>
          <button
            type="button"
            onClick={onCancel}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-300 hover:border-blue-500/60"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const u = useBtUpload();
  const [adUser, setAdUser] = useState(null);

  // Fetch the Windows AD user once on mount and set as default header for all uploads.
  useEffect(() => {
    fetchAdUser().then((info) => {
      if (info?.sam_account_name) {
        setAdUser(info);
        setCreatedByHeader(info.sam_account_name);
      }
    });
  }, []);
  const uploadPct =
    u.uploadProgress && u.uploadProgress.total > 0
      ? Math.max(0, Math.min(100, (100 * u.uploadProgress.done) / u.uploadProgress.total))
      : 0;
  const metrocountProgressLabel =
    uploadPct < 8
      ? "Queuing files..."
      : uploadPct < 97
        ? "Uploading and processing..."
        : "Finalizing results...";

  const normalizeMetrocountKind = (kind) => {
    const value = String(kind || "").toLowerCase();
    if (value === "class") return "CLASS";
    if (value === "volume") return "VOLUME";
    return "UNKNOWN";
  };

  const metrocountSourceFormat = (fileName, fallbackFormat) => {
    const raw = String(fallbackFormat || "").replace(/^\./, "").trim();
    if (raw) return raw.toUpperCase();
    const match = String(fileName || "").toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1].toUpperCase() : "TXT/PRN";
  };

  const metrocountErrorMessage = (summary, technical) => {
    const safeSummary = String(summary || "").trim();
    const safeTechnical = String(technical || "").trim();
    const genericSummary = new Set([
      "metrocount enqueue skipped.",
      "metrocount enqueue failed.",
      "metrocount job failed.",
      "metrocount async bulk response missing file result.",
    ]);

    const techLines = safeTechnical
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const bestTechLine = techLines.find((line) => !/^request id\s*:/i.test(line)) || techLines[0] || "";

    if (bestTechLine) {
      if (safeSummary && !genericSummary.has(safeSummary.toLowerCase())) {
        return `${safeSummary} ${bestTechLine}`;
      }
      return bestTechLine;
    }
    if (safeSummary) return safeSummary;
    return "Upload failed.";
  };

  const metrocountValidationSummary = (report) => {
    const fallback = {
      status: "pass",
      label: "Validation pass",
      message: "Validation checks passed.",
      checks: [],
      issues: [],
      passedCount: 0,
      warningCount: 0,
      errorCount: 0,
    };
    if (!report || typeof report !== "object") return fallback;
    const status = String(report.status || "pass").toLowerCase();
    const summary = String(report.summary || "").trim();
    const messages = Array.isArray(report.messages) ? report.messages : [];
    const firstMessage = String(messages[0]?.message || "").trim();
    const checksObject = report.checks && typeof report.checks === "object" ? report.checks : {};
    const checks = [
      { key: "column_mapping", label: "Mapping", status: String(checksObject.column_mapping || "pass").toLowerCase() },
      { key: "timestamps", label: "Timestamps", status: String(checksObject.timestamps || "pass").toLowerCase() },
      { key: "values", label: "Values", status: String(checksObject.values || "pass").toLowerCase() },
      { key: "source", label: "Source", status: String(checksObject.source || "pass").toLowerCase() },
    ];
    const issues = messages
      .filter((item) => item && typeof item === "object")
      .map((item, index) => ({
        id: `${item.category || "issue"}-${index}`,
        severity: String(item.severity || "warning").toLowerCase(),
        category: String(item.category || "general"),
        message: String(item.message || "").trim(),
      }))
      .filter((item) => item.message);
    const errorCount = Number(report.error_count || 0);
    const warningCount = Number(report.warning_count || 0);
    const passedCount = checks.filter((item) => item.status === "pass").length;

    if (status === "error") {
      return {
        status: "error",
        label: "Validation error",
        message: summary || firstMessage || "Validation errors were detected.",
        checks,
        issues,
        passedCount,
        warningCount,
        errorCount,
      };
    }
    if (status === "warning") {
      return {
        status: "warning",
        label: "Validation warning",
        message: summary || firstMessage || "Validation warnings were detected.",
        checks,
        issues,
        passedCount,
        warningCount,
        errorCount,
      };
    }
    return {
      status: "pass",
      label: "Validation pass",
      message: summary || "Validation checks passed.",
      checks,
      issues,
      passedCount,
      warningCount,
      errorCount,
    };
  };

  const metrocountCheckTone = (status) => {
    const value = String(status || "pass").toLowerCase();
    if (value === "error") {
      return u.d
        ? "border-red-500/70 bg-red-900/40 text-red-100"
        : "border-red-400 bg-red-100 text-red-800";
    }
    if (value === "warning") {
      return u.d
        ? "border-amber-500/70 bg-amber-900/40 text-amber-100"
        : "border-amber-400 bg-amber-100 text-amber-800";
    }
    return u.d
      ? "border-emerald-500/70 bg-emerald-900/35 text-emerald-100"
      : "border-emerald-400 bg-emerald-100 text-emerald-800";
  };

  const metrocountValidationTextTone = (status) => {
    const value = String(status || "pass").toLowerCase();
    if (value === "error") return u.d ? "text-red-100/95" : "text-red-900";
    if (value === "warning") return u.d ? "text-amber-100/95" : "text-amber-900";
    return u.d ? "text-emerald-100/95" : "text-emerald-900";
  };

  const metrocountResultRows = u.isMetrocountUpload
    ? [
        ...(Array.isArray(u.result?.dbRows)
          ? u.result.dbRows.map((row, i) => ({
              validation: metrocountValidationSummary(row.validation_report),
              id: `ok-${row.fileName}-${i}`,
              fileName: row.fileName,
              status: row.db_saved ? "Saved" : row.duplicate_skipped ? "Duplicate skipped" : "Not saved",
              kind: normalizeMetrocountKind(row.kind),
              sourceFormat: metrocountSourceFormat(row.fileName),
              isFailed: false,
              error: "",
            }))
          : []),
        ...(Array.isArray(u.result?.errorItems)
          ? u.result.errorItems.map((item, i) => ({
              id: `err-${item.path}-${i}`,
              fileName: item.path,
              status: "Failed",
              kind: normalizeMetrocountKind(item.kind),
              sourceFormat: metrocountSourceFormat(item.path, item.source_format),
              isFailed: true,
              validation: null,
              error: metrocountErrorMessage(item.summary, item.technical),
            }))
          : []),
        ...(Array.isArray(u.result?.skipped)
          ? u.result.skipped.map((entry, i) => {
              const raw = String(entry || "").trim();
              const matched = raw.match(/^([^:]+):\s*(.+)$/);
              const fileName = matched?.[1]?.trim() || `validation-${i + 1}`;
              const reason = matched?.[2]?.trim() || raw || "Validation failed.";
              return {
                id: `skip-${fileName}-${i}`,
                fileName,
                status: "Validation failed",
                kind: "UNKNOWN",
                sourceFormat: metrocountSourceFormat(fileName),
                isFailed: true,
                validation: null,
                error: reason,
              };
            })
          : []),
      ].sort((a, b) => String(a.fileName || "").localeCompare(String(b.fileName || "")))
    : [];

  return (
    <div className={`min-h-screen transition-colors duration-300 ${u.theme.bg}`}>
      {u.isBtUpload && u.showConfirmModal && u.confirmModalKind === "review" && (
        <BtUploadReviewModal
          diff={u.uploadReviewDiff}
          onConfirm={u.onConfirmUpload}
          onCancel={u.onCancelConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isBtUpload && u.showConfirmModal && u.confirmModalKind === "ready" && (
        <ConfirmUploadModal
          fileCount={u.generatedPlan?.totalClassified ?? u.fileItems.length}
          onConfirm={() => u.onConfirmUpload()}
          onCancel={u.onCancelConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isMetrocountUpload && u.showMetrocountExistingModal && (
        <MetrocountExistingModal
          existingFiles={u.metrocountExistingFiles}
          onConfirm={u.onConfirmMetrocountExisting}
          onCancel={u.onCancelMetrocountExistingConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      <header
        className={`sticky top-0 z-50 border-b backdrop-blur-xl ${
          u.d ? "bg-[#0a1525]/90 border-[#1e3052]" : "bg-white/90 border-slate-200"
        } shadow-sm`}
      >
        <div className="mx-auto max-w-3xl px-6 h-14 flex items-center justify-between">
          <div>
            <span className={`text-sm font-bold ${u.theme.text}`}>{u.selectedUploadType.label}</span>
            <span className={`ml-2 text-xs ${u.theme.textSub}`}>{u.selectedUploadType.subtitle}</span>
          </div>
          <div className="flex items-center gap-2">
            {adUser?.sam_account_name && (
              <span
                className={`hidden sm:inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border font-mono ${
                  u.d
                    ? "bg-[#0a1525] border-[#1e3052] text-slate-400"
                    : "bg-slate-100 border-slate-200 text-slate-500"
                }`}
                title={adUser.distinguished_name || adUser.sam_account_name}
              >
                {adUser.sam_account_name}
              </span>
            )}
            <button
              type="button"
              onClick={() => u.setIsDarkMode((v) => !v)}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold border transition-all duration-200 ${
                u.d
                  ? "bg-[#0a1525] border-[#1e3052] text-slate-300 hover:border-blue-600"
                  : "bg-slate-100 border-slate-200 text-slate-600 hover:border-blue-400"
              }`}
            >
              {u.d ? <SunIcon /> : <MoonIcon />}
              {u.d ? "Light" : "Dark"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-8 space-y-5">
        <section className={`rounded-2xl border p-2 transition-all duration-200 ${u.theme.card}`}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {UPLOAD_TABS.map((tab) => {
              const active = tab.id === u.activeUploadTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => u.onSwitchUploadTab(tab.id)}
                  className={`rounded-xl border px-4 py-3 text-left transition-all duration-150 ${
                    active
                      ? u.d
                        ? "border-blue-500 bg-blue-950/40"
                        : "border-blue-500 bg-blue-50"
                      : u.d
                        ? "border-[#1e3052] hover:border-blue-500/60"
                        : "border-slate-200 hover:border-blue-300"
                  }`}
                  aria-pressed={active}
                >
                  <p className={`text-sm font-bold ${u.theme.text}`}>{tab.short}</p>
                  <p className={`text-xs mt-1 ${u.theme.textSub}`}>{tab.label}</p>
                </button>
              );
            })}
          </div>
        </section>

        <section className={`relative overflow-visible rounded-2xl border p-6 pl-8 transition-all duration-200 ${u.theme.card}`}>
          {u.showDbValidationTab ? (
            <BtDbValidationTab
              open={u.dbValidationOpen}
              onClick={u.onToggleDbValidation}
              loading={u.dbValidationLoading}
              hasIssues={u.dbValidationHasIssues}
              issueCount={u.dbValidationIssueCount}
              theme={u.theme}
              d={u.d}
            />
          ) : null}
          <div className="flex items-center gap-2 mb-2">
            <div className="h-2 w-2 rounded-full bg-blue-500" />
            <h2 className={`text-lg font-bold ${u.theme.text}`}>{u.selectedUploadType.label}</h2>
          </div>
          <p className={`text-sm mb-6 ${u.theme.textSub}`}>
            {u.isMetrocountUpload ? (
              <>Upload MetroCount TXT files. Project ID is inferred from numeric filenames when available.</>
            ) : u.isTrjUpload ? (
              <>
                Enter <strong className={u.theme.text}>Project ID</strong> and{" "}
                <strong className={u.theme.text}>Location / Custom ID</strong> to ingest TRJ files already stored under{" "}
                <span className="font-mono">moved-from-storage/&lt;project&gt;/&lt;location&gt;</span>.
              </>
            ) : (
              <>
                Enter the target <strong className={u.theme.text}>Project ID</strong> and{" "}
                <strong className={u.theme.text}>Location / Custom ID</strong>. This tool can upload your folder directly
                to GCS.
              </>
            )}
          </p>

          <div className="space-y-5">
            {u.isBtUpload && u.dbValidationOpen ? (
              <BtDbValidationPanel
                result={u.dbValidationResult}
                loading={u.dbValidationLoading}
                error={u.dbValidationError}
                onClose={u.onCloseDbValidation}
                theme={u.theme}
                d={u.d}
              />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              {!u.isMetrocountUpload && (
              <div>
                <label className={u.labelCls}>
                  Project ID <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={u.projectId}
                  onChange={(e) => u.setProjectId(e.target.value)}
                  placeholder="e.g. 26-360050"
                  className={`${u.inputCls} ${
                    u.isTrjUpload && u.loading ? "cursor-not-allowed opacity-60" : ""
                  }`}
                  autoComplete="off"
                  disabled={u.isTrjUpload && u.loading}
                />
                {u.projectPathSegments?.length > 1 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Extension <span className="font-mono">{u.projectPathSegments[1]}</span> will be created under{" "}
                    <span className="font-mono">{u.projectPathSegments[0]}</span>.
                  </p>
                )}
                {u.projectId.trim() && !u.projectIdValid && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Use one folder name only. Do not include slashes, <span className="font-mono">.</span>, or{" "}
                    <span className="font-mono">..</span>.
                  </p>
                )}
              </div>
              )}
              {!u.isMetrocountUpload && (
                <div>
                  <label className={u.labelCls}>
                    Location / Custom ID <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={u.locationId}
                    onChange={(e) => u.setLocationId(e.target.value)}
                    placeholder="e.g. 360050 or 001"
                    className={`${u.inputCls} ${
                      u.isTrjUpload && u.loading ? "cursor-not-allowed opacity-60" : ""
                    }`}
                    autoComplete="off"
                    disabled={u.isTrjUpload && u.loading}
                  />
                  {u.locationId.trim() && !u.locationIdValid && (
                    <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                      Use one folder name only. Do not include slashes, <span className="font-mono">.</span>, or{" "}
                      <span className="font-mono">..</span>.
                    </p>
                  )}
                </div>
              )}
              {!u.isMetrocountUpload && !u.isTrjUpload && u.destinationPrefix && u.destinationReady && (
                <div className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${u.theme.success}`}>
                  Destination is ready. The generated structure will be created automatically.
                </div>
              )}
              {u.isTrjUpload && u.destinationPrefix && u.destinationReady && (
                <div
                  className={`sm:col-span-2 rounded-xl border px-4 py-3 text-sm ${
                    u.trjDetection.status === "ready"
                      ? u.theme.success
                      : u.trjDetection.status === "empty" || u.trjDetection.status === "error" || u.trjDetection.status === "invalid"
                        ? u.theme.errBox
                        : u.theme.warning
                  }`}
                >
                  {u.trjDetection.status === "invalid" ? (
                    <div className="space-y-2">
                      <p className="font-semibold">
                        {u.trjDetection.count} valid TRJ file{u.trjDetection.count === 1 ? "" : "s"} detected.
                      </p>
                      <div>
                        <p className="font-semibold">
                          {u.trjDetection.invalidFiles.length} invalid TRJ file
                          {u.trjDetection.invalidFiles.length === 1 ? "" : "s"} found:
                        </p>
                        <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-xs">
                          {u.trjDetection.invalidFiles.map((file) => (
                            <li key={file.object_name || file.file_name} className="font-mono break-all">
                              {file.file_name} - {file.reason || "cannot decode TRJ payload"}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : u.trjDetection.status === "ready" && u.trjDetection.folderCounts?.length > 0 ? (
                    <div className="space-y-1">
                      {u.trjDetection.folderCounts.map((row) => (
                        <p key={row.folder}>
                          {row.folder} folder: {row.trj_file_count} TRJ file
                          {row.trj_file_count === 1 ? "" : "s"}
                        </p>
                      ))}
                      <p className="font-semibold">
                        {u.trjDetection.count} total TRJ file{u.trjDetection.count === 1 ? "" : "s"} detected.
                      </p>
                    </div>
                  ) : (
                    u.trjDetection.message ||
                    (u.trjDetection.status === "checking"
                      ? "Checking GCS for TRJ files..."
                      : "Enter Project ID and Location / Custom ID to check GCS.")
                  )}
                </div>
              )}
            </div>

            {u.isMetrocountUpload && (
            <div>
              <label className={u.labelCls}>MetroCount TXT file</label>
              <input ref={u.folderInputRef} type="file" className="hidden" onChange={u.onPickFolderLegacy} />
              <button
                type="button"
                onClick={u.onSelectFolder}
                aria-label="Choose TXT file or drag TXT files here"
                className={`w-full rounded-2xl border-2 border-dashed min-h-[148px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors cursor-pointer ${
                  u.folderDragActive
                    ? u.d
                      ? "border-blue-500 bg-blue-950/35 ring-2 ring-blue-500/40"
                      : "border-blue-500 bg-blue-50 ring-2 ring-blue-400/50"
                    : u.d
                      ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
                      : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
                }`}
                onDragEnter={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  u.setFolderDragActive(true);
                }}
                onDragOver={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  u.setFolderDragActive(true);
                }}
                onDragLeave={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  const next = ev.relatedTarget;
                  if (next instanceof Node && ev.currentTarget.contains(next)) return;
                  u.setFolderDragActive(false);
                }}
                onDrop={u.onFolderDrop}
              >
                <p className={`text-base font-bold ${u.theme.text}`}>Choose MetroCount file(s)</p>
                <p className={`text-sm max-w-sm ${u.theme.textSub}`}>
                  Click to browse, or drag MetroCount .txt/.prn files onto this area.
                </p>
                {u.folderLabel ? (
                  <p className={`mt-2 text-sm font-mono ${u.theme.textSub}`}>
                    {u.folderLabel} — {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"}
                  </p>
                ) : null}
              </button>
            </div>
            )}

            {u.isBtUpload && (
            <div>
              <div className="flex items-center gap-1 mb-3">
                <label className={u.labelCls + " mb-0 mr-2"}>Pick mode</label>
                {["folder", "files"].map((mode) => {
                  const active = u.filePickMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        u.setFilePickMode(mode);
                        u.setFolderDragActive(false);
                      }}
                      className={`rounded-lg border px-3 py-1 text-xs font-semibold transition-all duration-150 ${
                        active
                          ? u.d
                            ? "border-blue-500 bg-blue-950/40 text-blue-300"
                            : "border-blue-500 bg-blue-50 text-blue-700"
                          : u.d
                            ? "border-[#1e3052] text-slate-400 hover:border-blue-500/50"
                            : "border-slate-200 text-slate-500 hover:border-blue-300"
                      }`}
                    >
                      {mode === "folder" ? "Folder" : "File(s)"}
                    </button>
                  );
                })}
              </div>

              <input ref={u.folderInputRef} type="file" className="hidden" onChange={u.onPickFolderLegacy} />
              <input ref={u.fileInputRef} type="file" multiple className="hidden" onChange={u.onPickFilesLegacy} />

              <button
                type="button"
                onClick={u.filePickMode === "files" ? u.onSelectFiles : u.onSelectFolder}
                aria-label={
                  u.filePickMode === "files"
                    ? "Choose files or drag files here"
                    : "Choose folder or drag a folder here"
                }
                className={`w-full rounded-2xl border-2 border-dashed min-h-[148px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors cursor-pointer ${
                  u.folderDragActive
                    ? u.d
                      ? "border-blue-500 bg-blue-950/35 ring-2 ring-blue-500/40"
                      : "border-blue-500 bg-blue-50 ring-2 ring-blue-400/50"
                    : u.d
                      ? "border-[#1e3052] hover:border-blue-500/50 hover:bg-[#0a1525]/40"
                      : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/80"
                }`}
                onDragEnter={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  u.setFolderDragActive(true);
                }}
                onDragOver={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  u.setFolderDragActive(true);
                }}
                onDragLeave={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  const next = ev.relatedTarget;
                  if (next instanceof Node && ev.currentTarget.contains(next)) return;
                  u.setFolderDragActive(false);
                }}
                onDrop={u.filePickMode === "files" ? u.onFilesDrop : u.onFolderDrop}
              >
                <p className={`text-base font-bold ${u.theme.text}`}>
                  {u.filePickMode === "files" ? "Choose file(s)" : "Choose folder"}
                </p>
                <p className={`text-sm max-w-sm ${u.theme.textSub}`}>
                  {u.filePickMode === "files"
                    ? "Click to browse, or drag individual files here."
                    : "Click to browse, or drag a folder from your computer onto this area."}
                </p>
                {u.folderLabel ? (
                  <p className={`mt-2 text-sm font-mono ${u.theme.textSub}`}>
                    {u.folderLabel} — {u.fileItems.length} file{u.fileItems.length === 1 ? "" : "s"}
                  </p>
                ) : null}
              </button>

              {!u.supportsDirectoryPicker && u.filePickMode === "folder" && (
                <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                  This browser uses the legacy folder picker (webkit). For the native folder dialog, use Chrome or Edge
                  on HTTPS or localhost.
                </p>
              )}
            </div>
            )}

            {/* Project ID mismatch alert — BT upload only */}
            {u.isBtUpload && u.projectMismatchCodes.size > 0 && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${u.theme.warning}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">⚠</span>
                  <div className="space-y-1">
                    <p className="font-semibold leading-snug">Project ID mismatch detected</p>
                    <p className={`text-xs leading-relaxed ${u.theme.textSub}`}>
                      The Project ID you entered (<span className="font-mono">{u.projectId.trim()}</span>) does not
                      match the project code(s) found in your selected filenames:{" "}
                      {[...u.projectMismatchCodes].map((c, i) => (
                        <Fragment key={c}>
                          {i > 0 && ", "}
                          <span className="font-mono font-semibold">{c}</span>
                        </Fragment>
                      ))}
                      . Please verify that you are uploading to the correct project before continuing.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {u.isMetrocountUpload && u.metrocountPlan.tasks.length > 0 && (
              <div className={`rounded-xl border p-3 ${u.theme.cardInner}`}>
                <div className="flex items-center justify-between mb-2">
                  <p className={`text-xs font-semibold uppercase tracking-wider ${u.theme.textMuted}`}>
                    Queue ({u.metrocountPlan.tasks.length})
                  </p>
                  <button
                    type="button"
                    onClick={u.clearMetrocountQueue}
                    className={`text-xs font-semibold ${u.theme.textSub} hover:text-blue-400`}
                  >
                    Clear
                  </button>
                </div>
                <ul className="space-y-1.5 max-h-44 overflow-y-auto">
                  {u.metrocountPlan.tasks.map((item, index) => {
                    const itemKey = u.metrocountFileKey(item.file);
                    return (
                      <li key={itemKey} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${u.theme.cardInner}`}>
                        <span className={`text-xs tabular-nums w-6 ${u.theme.textMuted}`}>{index + 1}.</span>
                        <div className="flex-1 min-w-0">
                          <span className={`text-xs font-mono break-all ${u.theme.text}`}>{item.fileName}</span>
                          {item.requiresMovementChoice && (
                            <div className="mt-1 flex items-center gap-2">
                              <label className={`text-[10px] uppercase tracking-wide ${u.theme.textMuted}`}>Direction map</label>
                              <select
                                value={item.classMovementPair || ""}
                                onChange={(e) => u.setMetrocountQueueMovement(itemKey, e.target.value)}
                                className={`rounded border px-1.5 py-0.5 text-[11px] ${
                                  u.d
                                    ? "bg-[#0a1525] border-[#2a3a57] text-slate-100"
                                    : "bg-white border-slate-300 text-slate-900"
                                }`}
                              >
                                <option value="" className={u.d ? "bg-[#0a1525] text-slate-100" : "bg-white text-slate-900"}>Select</option>
                                <option value="NT/ST" className={u.d ? "bg-[#0a1525] text-slate-100" : "bg-white text-slate-900"}>1=NT, 2=ST</option>
                                <option value="ST/NT" className={u.d ? "bg-[#0a1525] text-slate-100" : "bg-white text-slate-900"}>1=ST, 2=NT</option>
                                <option value="ET/WT" className={u.d ? "bg-[#0a1525] text-slate-100" : "bg-white text-slate-900"}>1=ET, 2=WT</option>
                                <option value="WT/ET" className={u.d ? "bg-[#0a1525] text-slate-100" : "bg-white text-slate-900"}>1=WT, 2=ET</option>
                              </select>
                            </div>
                          )}
                        </div>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border ${
                            item.predictedKind === "unknown"
                              ? u.d
                                ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                                : "border-amber-300 bg-amber-50 text-amber-700"
                              : u.theme.textSub
                          }`}
                        >
                          {u.kindBadgeLabel(item.predictedKind)}
                        </span>
                        <button
                          type="button"
                          onClick={() => u.removeMetrocountQueueItem(itemKey)}
                          className="text-[11px] font-semibold text-red-400 hover:text-red-300"
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>

              </div>
            )}

            {u.isMetrocountUpload && u.metrocountPlan.tasks.length > 0 && (
              <div
                className={`rounded-xl border p-3 text-sm ${
                  u.metrocountPrevalidation.status === "checking"
                    ? u.theme.warning
                    : u.metrocountPrevalidation.failedFiles > 0
                      ? u.theme.errBox
                      : u.theme.success
                }`}
              >
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">Pre-upload validation</p>
                {u.metrocountPrevalidation.status === "checking" ? (
                  <p className={u.theme.textSub}>Checking MetroCount file completeness before upload.</p>
                ) : u.metrocountPrevalidation.failedFiles > 0 ? (
                  <>
                    <p className={u.theme.textSub}>
                      Upload is disabled until {u.metrocountPrevalidation.failedFiles} file
                      {u.metrocountPrevalidation.failedFiles === 1 ? "" : "s"} pass pre-upload validation.
                    </p>
                    <ul className="mt-2 space-y-2 max-h-36 overflow-y-auto">
                      {u.metrocountPrevalidation.files.filter((row) => !row.ok).map((row) => (
                        <li key={row.file_name} className="rounded-lg border border-red-400/40 px-3 py-2">
                          <p className={`font-mono text-xs break-all ${u.theme.text}`}>{row.file_name}</p>
                          {(row.errors || []).slice(0, 2).map((error, index) => (
                            <p key={`${row.file_name}-${index}`} className={`mt-1 text-xs ${u.d ? "text-red-100/95" : "text-red-900"}`}>
                              {error}
                            </p>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : u.metrocountPrevalidation.status === "ready" ? (
                  <p className={u.theme.textSub}>
                    All {u.metrocountPrevalidation.okFiles} file{u.metrocountPrevalidation.okFiles === 1 ? "" : "s"} passed pre-upload validation.
                  </p>
                ) : null}
              </div>
            )}

            {u.clientHint && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  u.fileItems.length ? u.theme.warning : u.theme.errBox
                }`}
              >
                {u.clientHint}
              </div>
            )}

            {!u.isTrjUpload && !u.isMetrocountUpload && u.folderSummary && !u.postUploadMinimalUi && (
              <div className={`rounded-xl border p-4 space-y-3 ${u.theme.cardInner}`}>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                  <h3 className={`text-xs font-bold uppercase tracking-wider ${u.theme.text}`}>Upload validation</h3>
                </div>
                <p className={`text-sm leading-relaxed ${u.theme.text}`}>
                  Selected folder <span className="font-mono text-blue-400">{u.folderLabel || u.folderSummary.rootName}</span>{" "}
                  contains <strong>{u.generatedPlan.totalClassified}</strong> file
                  {u.generatedPlan.totalClassified === 1 ? "" : "s"} ready to upload.
                </p>
                <div className={`mt-3 rounded-xl border px-3 py-3 sm:px-4 sm:py-3.5 ${u.theme.cardInner}`}>
                  <p className={`text-xs font-bold uppercase tracking-wider mb-2 ${u.theme.textMuted}`}>File types</p>
                  <p
                    className={`text-sm font-medium font-mono leading-snug flex flex-wrap items-baseline justify-center sm:justify-start gap-x-0.5 gap-y-1.5 ${u.theme.text}`}
                  >
                    {u.folderSummary.byExtension.map(([ext, n], i) => (
                      <Fragment key={ext}>
                        {i > 0 ? (
                          <span className={`mx-1.5 select-none text-sm font-normal ${u.theme.textMuted}`} aria-hidden>
                            ·
                          </span>
                        ) : null}
                        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
                          <span>{ext}</span>
                          <span className="text-blue-400 tabular-nums font-semibold">({n})</span>
                        </span>
                      </Fragment>
                    ))}
                  </p>
                </div>
                <p className={`text-sm leading-relaxed border-t pt-3 ${u.theme.divider} ${u.theme.textSub}`}>
                  <strong className={u.theme.text}>Please review</strong> the file count and file types above before you
                  upload. The tool will organize the files automatically.
                </p>
              </div>
            )}

            {u.bannerAlert && (
              <div className={`rounded-xl border px-4 py-3 text-sm ${u.theme.errBox}`}>
                <div className="flex gap-2">
                  <span className="font-bold flex-shrink-0">!</span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="leading-relaxed">{u.bannerAlert.summary}</p>
                    {u.bannerAlert.technical ? (
                      <details className={`text-xs ${u.theme.textMuted}`}>
                        <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                          Technical details (for support)
                        </summary>
                        <pre
                          className={`mt-2 whitespace-pre-wrap break-all rounded-lg border p-2 font-mono ${
                            u.d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                          }`}
                        >
                          {u.bannerAlert.technical}
                        </pre>
                      </details>
                    ) : null}
                  </div>
                </div>
              </div>
            )}

            {!u.postUploadMinimalUi && (
              <div className={`border-t pt-5 ${u.theme.divider}`}>
                <button
                  type="button"
                  disabled={!u.canUpload}
                  onClick={u.onUpload}
                  className={`flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold shadow-sm transition-all duration-200 ${
                    u.canUpload ? u.theme.btn : u.theme.btnDisabled
                  }`}
                >
                  {u.loading ? (
                    <>
                      <Spinner size={15} />
                      {u.isTrjUpload ? "Processing…" : "Uploading…"}
                    </>
                  ) : (
                    u.isTrjUpload ? "Process" : "Upload"
                  )}
                </button>
                {u.isTrjUpload && !u.destinationReady && (u.projectId.trim() || u.locationId.trim()) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled until both Project ID and Location / Custom ID are valid.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjDetection.status === "checking" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Checking GCS before processing.</p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjDetection.status === "empty" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled because no existing TRJ files were found for this project and location.
                  </p>
                )}
                {u.isTrjUpload && u.destinationReady && u.trjDetection.status === "invalid" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Process stays disabled until invalid TRJ files are removed or replaced.
                  </p>
                )}
                {!u.isMetrocountUpload && !u.isTrjUpload && !u.destinationReady && (u.projectId.trim() || u.locationId.trim()) && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until both Project ID and Location / Custom ID are valid folder names.
                  </p>
                )}
                {!u.isMetrocountUpload && !u.isTrjUpload && u.destinationReady && u.fileItems.length > 0 && !u.generatedPlanReady && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until there is at least one file ready for the generated structure.
                  </p>
                )}
                {!u.isMetrocountUpload && !u.isTrjUpload && u.fileItems.length > 0 && u.csvValidating && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Checking manual-count CSV files for empty or corrupted data…
                  </p>
                )}
                {!u.isMetrocountUpload &&
                  !u.isTrjUpload &&
                  u.fileItems.length > 0 &&
                  !u.csvValidating &&
                  !u.csvValidationOk && (
                    <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                      Upload stays disabled until all manual-count CSV files contain valid count data.
                    </p>
                  )}
                {!u.isMetrocountUpload && !u.isTrjUpload && u.destinationReady && !u.fileItems.length && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Select a folder to upload first.</p>
                )}
                {u.isMetrocountUpload && !u.metrocountPlan.tasks.length && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>Select one or more MetroCount TXT files first.</p>
                )}
                {u.isMetrocountUpload && u.metrocountPrevalidation.status === "checking" && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled while pre-upload validation is checking for missing values, nulls, and duplicates.
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountPrevalidation.failedFiles > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until all MetroCount files pass pre-upload data validation.
                  </p>
                )}
                {u.isMetrocountUpload && u.metrocountMissingMovementCount > 0 && (
                  <p className={`mt-2 text-xs ${u.theme.textMuted}`}>
                    Upload stays disabled until movement is selected for all class files without bounds in the filename
                    ({u.metrocountMissingMovementCount} remaining).
                  </p>
                )}
                {u.isTrjUpload && u.loading && (
                  <div className="mt-4 space-y-1.5">
                    <div className={`flex justify-between text-xs font-medium ${u.theme.textSub}`}>
                      <span>Uploading TRJ to Database</span>
                      <span className="tabular-nums text-blue-400">{Math.min(100, Math.round(u.trjProgress))}%</span>
                    </div>
                    <div
                      className={`h-2.5 rounded-full overflow-hidden ${u.d ? "bg-[#1e3052]" : "bg-slate-200"}`}
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, Math.round(u.trjProgress))}
                    >
                      <div
                        className="h-full bg-blue-500 transition-[width] duration-300 ease-out"
                        style={{ width: `${Math.min(100, u.trjProgress)}%` }}
                      />
                    </div>
                  </div>
                )}
                {!u.isTrjUpload && u.loading && u.uploadProgress && u.uploadProgress.total > 0 && (
                  <div
                    className={`mt-4 space-y-1.5 ${
                      u.isMetrocountUpload
                        ? `mc-upload-progress ${u.d ? "mc-upload-progress--dark" : "mc-upload-progress--light"}`
                        : ""
                    }`}
                  >
                    <div className={`flex justify-between text-xs font-medium ${u.theme.textSub}`}>
                      <span>{u.isMetrocountUpload ? metrocountProgressLabel : "Upload to DB"}</span>
                      <span className={`tabular-nums ${u.isMetrocountUpload ? "mc-upload-progress__value" : "text-blue-400"}`}>
                        {uploadPct.toFixed(1)}%
                      </span>
                    </div>
                    <div
                      className={
                        u.isMetrocountUpload
                          ? "mc-upload-progress__track"
                          : `h-2.5 rounded-full overflow-hidden ${u.d ? "bg-[#1e3052]" : "bg-slate-200"}`
                      }
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(uploadPct)}
                    >
                      <div
                        className={
                          u.isMetrocountUpload
                            ? "mc-upload-progress__fill"
                            : "h-full bg-blue-500 transition-[width] duration-300 ease-out"
                        }
                        style={{
                          width: `${uploadPct}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {u.postUploadMinimalUi && (
              <p className={`text-sm leading-relaxed ${u.theme.textSub}`}>
                {u.isMetrocountUpload
                  ? <>Select more MetroCount TXT files (click or drag above) to show <strong className={u.theme.text}>Upload</strong> again.</>
                  : <>Choose another folder (click or drag above) to run validation and show <strong className={u.theme.text}>Upload</strong> again.</>
                }
              </p>
            )}
          </div>
        </section>

        {u.result && (
          <section className={`rounded-2xl border p-6 space-y-4 ${u.theme.card}`}>
            <h3 className={`text-sm font-bold uppercase tracking-wider ${u.theme.text}`}>Result</h3>
            {!u.isTrjUpload && !u.isMetrocountUpload && u.folderSummary && !u.postUploadMinimalUi && (
              <p className={`text-xs leading-relaxed ${u.theme.textMuted}`}>
                Your selection was <strong className={u.theme.text}>{u.folderSummary.totalFiles}</strong> file
                {u.folderSummary.totalFiles === 1 ? "" : "s"}
                {u.folderSummary.nestedCount > 0
                  ? ` across ${u.folderSummary.nestedCount} subfolder path(s).`
                  : " with no nested subfolders."}
              </p>
            )}

            {u.result.uploaded?.length > 0 && !u.isMetrocountUpload && (
              <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">
                  {u.isMetrocountUpload ? "Saved to database" : "Uploaded file types"}
                </p>
                <UploadedFilesByType
                  groups={u.uploadedByExtension}
                  pickedFolderLabel={u.folderLabel}
                  theme={u.theme}
                  d={u.d}
                />
              </div>
            )}

            {u.isTrjUpload && u.result.ingest_summary && (
              <div className={`rounded-xl border p-4 ${u.theme.success}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-3">TRJ DATABASE STATUS</p>
                <p className={`text-sm ${u.theme.text}`}>{u.result.ingest_summary.message}</p>
                <p className={`mt-2 text-sm ${u.theme.textSub}`}>
                  {u.result.ingest_summary.trj_file_count || 0} TRJ file(s) uploaded,{" "}
                  {u.result.ingest_summary.trajectory_count || 0} trajectory row(s).
                  {(u.result.ingest_summary.skipped_file_count || 0) > 0
                    ? ` ${u.result.ingest_summary.skipped_file_count} file(s) skipped (already processed).`
                    : null}
                </p>
              </div>
            )}

            {u.isMetrocountUpload && metrocountResultRows.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.cardInner}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">MetroCount file results</p>
                <ul className="space-y-2 max-h-72 overflow-y-auto">
                  {metrocountResultRows.map((row) => (
                    <li
                      key={row.id}
                      className={`rounded-lg border px-3 py-2 ${
                        row.isFailed
                          ? u.d
                            ? "border-red-700/60 bg-red-950/35"
                            : "border-red-300/90 bg-red-50"
                          : u.d
                            ? "border-emerald-700/60 bg-emerald-950/35"
                            : "border-emerald-300/90 bg-emerald-50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`font-mono text-xs break-all min-w-0 flex-1 ${u.theme.text}`}>{row.fileName}</p>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${u.theme.textSub}`}>{row.sourceFormat}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${u.theme.textSub}`}>{row.kind}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                            row.isFailed
                              ? u.d
                                ? "border-red-500/70 bg-red-900/40 text-red-100"
                                : "border-red-400 bg-red-100 text-red-800"
                              : u.d
                                ? "border-emerald-500/70 bg-emerald-900/40 text-emerald-100"
                                : "border-emerald-400 bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {row.status}
                        </span>
                        {!row.isFailed && row.validation ? (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                              row.validation.status === "error"
                                ? u.d
                                  ? "border-red-500/70 bg-red-900/40 text-red-100"
                                  : "border-red-400 bg-red-100 text-red-800"
                                : row.validation.status === "warning"
                                  ? u.d
                                    ? "border-amber-500/70 bg-amber-900/40 text-amber-100"
                                    : "border-amber-400 bg-amber-100 text-amber-800"
                                  : u.d
                                    ? "border-yellow-500/70 bg-yellow-900/35 text-yellow-100"
                                    : "border-yellow-400 bg-yellow-100 text-yellow-800"
                            }`}
                          >
                            {row.validation.label}
                          </span>
                        ) : null}
                      </div>
                      {row.isFailed && row.error ? (
                        <p className={`text-xs mt-1.5 leading-snug ${u.d ? "text-red-100/95" : "text-red-900"}`}>{row.error}</p>
                      ) : !row.isFailed && row.validation ? (
                        <div className="mt-2 space-y-2">
                          <p className={`text-xs leading-snug ${metrocountValidationTextTone(row.validation.status)}`}>
                            {row.validation.message}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {row.validation.checks.map((check) => (
                              <span
                                key={`${row.id}-${check.key}`}
                                className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${metrocountCheckTone(check.status)}`}
                              >
                                {check.label}: {check.status === "pass" ? "Passed" : check.status === "error" ? "Error" : "Warning"}
                              </span>
                            ))}
                          </div>
                          <div className={`text-[11px] ${u.theme.textSub}`}>
                            {row.validation.passedCount} passed
                            {row.validation.warningCount ? `, ${row.validation.warningCount} warning${row.validation.warningCount === 1 ? "" : "s"}` : ""}
                            {row.validation.errorCount ? `, ${row.validation.errorCount} error${row.validation.errorCount === 1 ? "" : "s"}` : ""}
                          </div>
                          {row.validation.issues.length > 0 ? (
                            <ul className="space-y-1">
                              {row.validation.issues.slice(0, 3).map((issue) => (
                                <li
                                  key={`${row.id}-${issue.id}`}
                                  className={`text-xs leading-snug ${metrocountValidationTextTone(issue.severity)}`}
                                >
                                  {issue.message}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {u.retryQueue.length > 0 ? (
                  <button
                    type="button"
                    disabled={!u.canRetryFailed}
                    onClick={u.onRetryFailed}
                    className={`mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-sm transition-all duration-200 ${
                      u.canRetryFailed ? u.theme.btn : u.theme.btnDisabled
                    }`}
                  >
                    {u.loading ? (
                      <>
                        <Spinner size={15} />
                        Retrying…
                      </>
                    ) : (
                      `Retry failed files (${u.retryQueue.length})`
                    )}
                  </button>
                ) : null}
              </div>
            )}

            {!u.isTrjUpload && !u.isMetrocountUpload && u.result.skipped?.length > 0 && (
              <div className={`rounded-xl border p-4 ${u.theme.warning}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">Skipped (validation)</p>
                <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
                  {u.result.skipped.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {!u.isTrjUpload &&
              !u.isMetrocountUpload &&
              ((u.result.removed_gcs?.length ?? 0) > 0 || (u.result.removed_db?.length ?? 0) > 0) && (
              <div className={`rounded-xl border p-4 ${u.theme.cardInner}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-2">Removed from storage</p>
                {(u.result.removed_gcs?.length ?? 0) > 0 && (
                  <ul className="text-xs space-y-1 max-h-32 overflow-y-auto font-mono">
                    {u.result.removed_gcs.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
                {(u.result.removed_db?.length ?? 0) > 0 && (
                  <p className={`text-xs mt-2 ${u.theme.textMuted}`}>
                    Database plot removed for {u.result.removed_db.length} CSV file
                    {u.result.removed_db.length === 1 ? "" : "s"}.
                  </p>
                )}
              </div>
            )}

            {(u.result.errorItems?.length ?? 0) > 0 && !u.isMetrocountUpload && (
              <div className={`rounded-xl border p-4 ${u.theme.errBox}`}>
                <p className="text-xs font-semibold uppercase tracking-wider mb-1">Could not upload</p>
                <p className={`text-xs mb-3 leading-relaxed ${u.theme.textSub}`}>
                  These files did not finish. You can try again without re-selecting the folder.
                </p>
                <ul className="space-y-3 max-h-64 overflow-y-auto">
                  {u.result.errorItems.map((item, i) => (
                    <li
                      key={`${item.path}-${i}`}
                      className={`rounded-lg border px-3 py-2.5 ${
                        u.d ? "border-red-900/40 bg-[#0a1525]/40" : "border-red-200/80 bg-white/50"
                      }`}
                    >
                      <p className={`font-mono text-[11px] break-all mb-1 ${u.theme.textMuted}`}>{item.path}</p>
                      <p className={`text-sm leading-snug ${u.theme.text}`}>{item.summary}</p>
                      {item.technical ? (
                        <details className={`mt-2 text-xs ${u.theme.textMuted}`}>
                          <summary className="cursor-pointer font-semibold text-blue-400 hover:underline">
                            Technical details (for support)
                          </summary>
                          <pre
                            className={`mt-1.5 whitespace-pre-wrap break-all rounded border p-2 font-mono text-[11px] ${
                              u.d ? "border-[#1e3052] bg-[#070d1a]" : "border-slate-200 bg-slate-100"
                            }`}
                          >
                            {item.technical}
                          </pre>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {u.retryQueue.length > 0 ? (
                  <button
                    type="button"
                    disabled={!u.canRetryFailed}
                    onClick={u.onRetryFailed}
                    className={`mt-4 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-sm transition-all duration-200 ${
                      u.canRetryFailed ? u.theme.btn : u.theme.btnDisabled
                    }`}
                  >
                    {u.loading ? (
                      <>
                        <Spinner size={15} />
                        Retrying…
                      </>
                    ) : (
                      `Retry failed files (${u.retryQueue.length})`
                    )}
                  </button>
                ) : null}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
