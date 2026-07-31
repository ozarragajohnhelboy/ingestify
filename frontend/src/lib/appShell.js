import appPackage from "../../package.json";

/** Centered app column — use the available viewport so data-dense analytics do not feel cramped. */
export const APP_SHELL = "mx-auto max-w-[1800px] min-w-[min(100%,320px)] px-4 sm:px-6";
export const APP_SHELL_STYLE = {
  width:
    "min(1800px, calc(100vw - var(--bt-tools-nav-rail, 0px) - var(--bt-file-sidebar-w, 0px) - 32px))",
};
/** Drop / pick area — taller min height so the box is not overly flat at wide widths. */
export const PICK_AREA_CLASS =
  "w-full rounded-2xl border-2 border-dashed min-h-[260px] sm:min-h-[286px] flex flex-col items-center justify-center gap-2 px-5 py-10 text-center transition-colors cursor-pointer";
export const APP_VERSION = appPackage.version || "unknown";

export function formatDurationMs(value) {
  const ms = Number(value) || 0;
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds - minutes * 60;
  return `${minutes}m ${remaining.toFixed(1)}s`;
}
