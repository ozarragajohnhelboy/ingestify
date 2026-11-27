/**
 * Visual identity of the ALG Report column groups (Algorithm Counts, Manual Counts, Difference,
 * Percentage), shared by the volume, class and saved report tables so the four categories are easy
 * to tell apart in Light and Dark Mode:
 * - `band`: the group title header — a tinted band with the group's color and a thick bottom rule;
 * - `sub`: the group's column headers (directions / FHWA classes) — a lighter tint in the same color;
 * - `cell`: a faint tint for the group's values (translucent, so row highlights still show through);
 * - `start`: a thick left rule on the first column of the group, so the boundary stays visible while scrolling.
 * Hues avoid amber/yellow, which mark edited cells and rows that still need a review decision.
 */
const STYLES = {
  algorithm: {
    light: {
      band: "bg-indigo-100 text-indigo-800 border-b-2 border-b-indigo-400",
      sub: "bg-indigo-50 text-indigo-700",
      cell: "bg-indigo-500/[0.04]",
      start: "border-l-2 border-l-indigo-400",
    },
    dark: {
      band: "bg-indigo-500/20 text-indigo-200 border-b-2 border-b-indigo-400/70",
      sub: "bg-indigo-500/10 text-indigo-300",
      cell: "bg-indigo-400/[0.06]",
      start: "border-l-2 border-l-indigo-400/70",
    },
  },
  manual: {
    light: {
      band: "bg-teal-100 text-teal-800 border-b-2 border-b-teal-500",
      sub: "bg-teal-50 text-teal-700",
      cell: "bg-teal-500/[0.05]",
      start: "border-l-2 border-l-teal-500",
    },
    dark: {
      band: "bg-teal-500/20 text-teal-200 border-b-2 border-b-teal-400/70",
      sub: "bg-teal-500/10 text-teal-300",
      cell: "bg-teal-400/[0.06]",
      start: "border-l-2 border-l-teal-400/70",
    },
  },
  difference: {
    light: {
      band: "bg-orange-100 text-orange-800 border-b-2 border-b-orange-400",
      sub: "bg-orange-50 text-orange-700",
      cell: "bg-orange-500/[0.04]",
      start: "border-l-2 border-l-orange-400",
    },
    dark: {
      band: "bg-orange-500/20 text-orange-200 border-b-2 border-b-orange-400/70",
      sub: "bg-orange-500/10 text-orange-300",
      cell: "bg-orange-400/[0.06]",
      start: "border-l-2 border-l-orange-400/70",
    },
  },
  percentage: {
    light: {
      band: "bg-fuchsia-100 text-fuchsia-800 border-b-2 border-b-fuchsia-400",
      sub: "bg-fuchsia-50 text-fuchsia-700",
      cell: "bg-fuchsia-500/[0.04]",
      start: "border-l-2 border-l-fuchsia-400",
    },
    dark: {
      band: "bg-fuchsia-500/20 text-fuchsia-200 border-b-2 border-b-fuchsia-400/70",
      sub: "bg-fuchsia-500/10 text-fuchsia-300",
      cell: "bg-fuchsia-400/[0.06]",
      start: "border-l-2 border-l-fuchsia-400/70",
    },
  },
};

const NONE = { band: "", sub: "", cell: "", start: "" };

/** Class names for one ALG Report column group (`algorithm`, `manual`, `difference`, `percentage`). */
export function algGroupStyle(groupId, d) {
  const style = STYLES[groupId];
  if (!style) return NONE;
  return d ? style.dark : style.light;
}

/** The thick rule that starts the EDIT PANEL preview group (sky, like its preview tint). */
export function algPreviewStart(d) {
  return d ? "border-l-2 border-l-sky-400/70" : "border-l-2 border-l-sky-400";
}

/** The thick rule that starts a group: only on the group's first visible column. */
export function algGroupStart(groupId, index, d) {
  return index === 0 ? algGroupStyle(groupId, d).start : "";
}
