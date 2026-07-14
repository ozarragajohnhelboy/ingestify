import { formatFromFolderDisplayPath } from "../lib/uploadClassification.js";
import { CheckUploadedIcon } from "./icons.jsx";

const MAX_VISIBLE_GROUPS = 5;
/** Approximate collapsed row height (px) incl. padding and subtext. */
const GROUP_ROW_HEIGHT_PX = 64;
const GROUP_ROW_GAP_PX = 8;

/**
 * Expandable per-extension breakdown of uploaded files (BT upload results).
 */
export function UploadedFilesByType({ groups, pickedFolderLabel, theme, d, maxVisible = MAX_VISIBLE_GROUPS }) {
  if (!groups?.length) return null;

  const rowBorder = d ? "border-emerald-800/40 bg-[#0a1525]/50" : "border-emerald-200/80 bg-white/60";
  const detailBg = d ? "bg-[#070d1a]/60 border-[#1e3052]" : "bg-slate-50 border-slate-200";
  const scrollable = groups.length > maxVisible;
  const listMaxHeight = scrollable
    ? maxVisible * GROUP_ROW_HEIGHT_PX + (maxVisible - 1) * GROUP_ROW_GAP_PX
    : undefined;

  return (
    <ul
      className={`space-y-2 ${scrollable ? "overflow-y-auto pr-1" : ""}`}
      style={scrollable ? { maxHeight: `${listMaxHeight}px` } : undefined}
    >
      {groups.map((group) => (
        <li key={group.ext} className={`rounded-lg border overflow-hidden ${rowBorder}`}>
          <details className="group">
            <summary
              className={`flex cursor-pointer list-none items-start gap-3 px-3 py-2.5 [&::-webkit-details-marker]:hidden ${theme.text}`}
            >
              <span className="mt-0.5 flex-shrink-0 text-emerald-500" aria-hidden>
                <CheckUploadedIcon />
              </span>
              <div className="min-w-0 flex-1">
                <p className={`font-mono text-sm ${theme.text}`}>
                  <span
                    className={`mr-2 inline-block text-[10px] font-bold uppercase tracking-wide transition-transform group-open:rotate-90 ${theme.textMuted}`}
                    aria-hidden
                  >
                    ▶
                  </span>
                  {group.ext}{" "}
                  <span className="tabular-nums text-emerald-500/90">({group.count})</span> uploaded
                </p>
                <p className={`mt-0.5 text-xs ${theme.textMuted}`}>Click to show file names</p>
              </div>
            </summary>
            <div className={`border-t px-3 py-2 ${detailBg}`}>
              <ul className="max-h-52 space-y-2 overflow-y-auto text-xs">
                {group.files.map((file) => (
                  <li key={file.path} className="leading-snug">
                    <p className={`font-mono break-all font-medium ${theme.text}`}>{file.fileName}</p>
                    {file.sourceFolder || pickedFolderLabel ? (
                      <p className={`mt-0.5 ${theme.textSub}`}>
                        From folder:{" "}
                        <span className="font-mono">
                          {formatFromFolderDisplayPath(file.sourceFolder, pickedFolderLabel)}
                        </span>
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
