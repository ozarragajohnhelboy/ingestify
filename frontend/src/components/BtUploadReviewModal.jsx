import { useEffect, useMemo, useState } from "react";
import {
  defaultOverwriteSelection,
  toggleOne,
  toggleSelectAll,
} from "../lib/uploadReview.js";

function formatBytes(n) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function CheckboxList({ items, selected, onToggle, onSelectAll, d, theme, emptyLabel }) {
  const allNames = items.map((i) => i.object_name);
  const allChecked = allNames.length > 0 && allNames.every((n) => selected.has(n));
  const someChecked = allNames.some((n) => selected.has(n));

  if (!items.length) {
    return <p className={`text-xs ${theme.textMuted}`}>{emptyLabel}</p>;
  }

  return (
    <div className="space-y-2">
      <label className={`flex items-center gap-2 text-xs font-semibold cursor-pointer ${theme.textSub}`}>
        <input
          type="checkbox"
          className="rounded border-slate-500"
          checked={allChecked}
          ref={(el) => {
            if (el) el.indeterminate = someChecked && !allChecked;
          }}
          onChange={(e) => onSelectAll(toggleSelectAll(selected, allNames, e.target.checked))}
        />
        Select all ({items.length})
      </label>
      <ul
        className={`max-h-40 overflow-y-auto text-xs space-y-1.5 rounded-xl border p-3 ${theme.cardInner}`}
      >
        {items.map((row) => (
          <li key={row.object_name} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 rounded border-slate-500 shrink-0"
              checked={selected.has(row.object_name)}
              onChange={() => onToggle(toggleOne(selected, row.object_name))}
            />
            <span className={`font-mono break-all flex-1 ${theme.text}`}>
              {row.object_name}
              {row.size_bytes ? (
                <span className={`ml-1 ${theme.textMuted}`}>({formatBytes(row.size_bytes)})</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PathList({ paths, theme, emptyLabel }) {
  if (!paths.length) {
    return <p className={`text-xs ${theme.textMuted}`}>{emptyLabel}</p>;
  }
  return (
    <ul className={`max-h-32 overflow-y-auto text-xs space-y-1 rounded-xl border p-3 ${theme.cardInner}`}>
      {paths.map((p) => (
        <li key={p} className={`font-mono break-all ${theme.text}`}>
          {p}
        </li>
      ))}
    </ul>
  );
}

/**
 * Review GCS diff before BT upload: append renames, removed orphans, and new files.
 */
export function BtUploadReviewModal({ diff, onConfirm, onCancel, d, theme, appendMode = false }) {
  const [overwriteSelected, setOverwriteSelected] = useState(() => new Set());
  const [removeSelected, setRemoveSelected] = useState(() => new Set());

  useEffect(() => {
    if (diff) {
      setOverwriteSelected(defaultOverwriteSelection(diff));
      setRemoveSelected(new Set());
    }
  }, [diff]);

  const appendRenames = diff?.append_renames || [];

  const uploadCount = useMemo(() => {
    if (!diff) return 0;
    const newSet = new Set(diff.new_files || []);
    if (appendMode) {
      return newSet.size + (diff.overwrites?.length ?? 0);
    }
    const ow = (diff.overwrites || []).filter((e) => overwriteSelected.has(e.object_name));
    return newSet.size + ow.length;
  }, [diff, overwriteSelected, appendMode]);

  const canProceed = uploadCount > 0 || removeSelected.size > 0;

  const overwrites = diff?.overwrites || [];
  const removed = diff?.removed || [];
  const newFiles = diff?.new_files || [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(3px)" }}
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border p-6 shadow-2xl space-y-5 ${theme.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h2 className={`text-base font-bold ${theme.text}`}>Review upload</h2>
          <p className={`text-sm mt-1 leading-relaxed ${theme.textSub}`}>
            {appendMode
              ? "Some files already exist in GCS. Re-uploads will be saved with a (1), (2), … suffix instead of replacing the originals."
              : "Some files already exist for this project and location. Review what to replace or remove before continuing."}
          </p>
        </div>

        {diff ? (
          <>
            {overwrites.length > 0 ? (
              <section className="space-y-2">
                <h3 className={`text-xs font-bold uppercase tracking-wider ${theme.textMuted}`}>
                  {appendMode ? "Already exist — will append as" : "Already exist — overwrite?"}
                </h3>
                {appendMode ? (
                  <ul className={`max-h-40 overflow-y-auto text-xs space-y-1.5 rounded-xl border p-3 ${theme.cardInner}`}>
                    {appendRenames.map((row) => (
                      <li key={row.planned_path} className={`font-mono break-all ${theme.text}`}>
                        {row.planned_path}
                        <span className={`mx-1 ${theme.textMuted}`}>→</span>
                        <span className="text-emerald-400/90">{row.upload_path}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <>
                    <p className={`text-xs ${theme.textSub}`}>
                      Checked files will be replaced with your new versions.
                    </p>
                    <CheckboxList
                      items={overwrites}
                      selected={overwriteSelected}
                      onToggle={setOverwriteSelected}
                      onSelectAll={setOverwriteSelected}
                      d={d}
                      theme={theme}
                      emptyLabel=""
                    />
                  </>
                )}
              </section>
            ) : null}

            {removed.length > 0 ? (
              <section className="space-y-2">
                <h3 className={`text-xs font-bold uppercase tracking-wider ${theme.textMuted}`}>
                  Previously uploaded — not in your selection
                </h3>
                <p className={`text-xs ${theme.textSub}`}>
                  These files were uploaded before but are not in your current selection. Check any
                  you want to remove.
                </p>
                <CheckboxList
                  items={removed}
                  selected={removeSelected}
                  onToggle={setRemoveSelected}
                  onSelectAll={setRemoveSelected}
                  d={d}
                  theme={theme}
                  emptyLabel=""
                />
              </section>
            ) : null}

            {newFiles.length > 0 ? (
              <section className="space-y-2">
                <h3 className={`text-xs font-bold uppercase tracking-wider text-emerald-500/90`}>
                  New files
                </h3>
                <p className={`text-xs ${theme.textSub}`}>
                  These files are not in GCS yet and will be uploaded when you proceed.
                </p>
                <PathList paths={newFiles} theme={theme} emptyLabel="" />
              </section>
            ) : null}
          </>
        ) : null}

        <div className="flex gap-3 pt-2 sticky bottom-0">
          <button
            type="button"
            disabled={!diff || !canProceed}
            onClick={() =>
              onConfirm({
                overwriteSelected,
                removeSelected,
              })
            }
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${theme.btn}`}
          >
            {`Proceed (${uploadCount} upload${uploadCount === 1 ? "" : "s"}${removeSelected.size ? `, ${removeSelected.size} remove` : ""})`}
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
