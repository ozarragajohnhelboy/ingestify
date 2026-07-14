export const FHWA_NAMES = [
  "Motorcycles", "Passenger Cars", "Pickups & Vans", "Buses",
  "2-Axle Trucks", "3-Axle Trucks", "4-Axle Trucks",
  "5-Axle Single", "5-Axle Multi", "6-Axle Multi",
  "7-Axle", "8-Axle", "9+ Axle",
];

export const ALL_FHWA_CLASSES = Array.from({ length: 13 }, (_, i) => `FHWA${i + 1}`);
export const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DAYS_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const CHART_OPTIONS = {
  volumeOverTime: [
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "stackedArea",label: "Stacked Area",icon: "◭" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "waterfall",  label: "Waterfall",   icon: "⬇" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  hourlyDistribution: [
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  classDistribution: [
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "treemap",    label: "Treemap",     icon: "⊟" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  dayOfWeek: [
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "hbar",       label: "H. Bar",      icon: "≡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrix",     label: "Table",       icon: "⊞" },
  ],
  classInterval: [
    { value: "stackedBar", label: "Stacked Bar", icon: "▩" },
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "stackedArea",label: "Stacked Area",icon: "◭" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrixMulti",label: "Table",       icon: "⊞" },
  ],
  dirComparison: [
    { value: "area",       label: "Area",        icon: "▲" },
    { value: "line",       label: "Line",        icon: "╱" },
    { value: "bar",        label: "Bar",         icon: "▬" },
    { value: "stackedBar", label: "Stacked Bar", icon: "▩" },
    { value: "radar",      label: "Radar",       icon: "⬡" },
    { value: "scatter",    label: "Scatter",     icon: "⠿" },
    { value: "pie",        label: "Pie",         icon: "◔" },
    { value: "donut",      label: "Donut",       icon: "◎" },
    { value: "bubble",     label: "Bubble",      icon: "⬤" },
    { value: "heatmap",    label: "Heatmap",     icon: "▦" },
    { value: "matrixMulti",label: "Table",       icon: "⊞" },
  ],
};

export const CLASS_PALETTE_DARK  = ["#60a5fa","#34d399","#f59e0b","#a78bfa","#fb7185","#94a3b8","#22d3ee","#f472b6","#facc15","#4ade80","#c084fc","#f87171","#2dd4bf"];
export const CLASS_PALETTE_LIGHT = ["#2563eb","#059669","#d97706","#7c3aed","#e11d48","#475569","#0891b2","#be185d","#ca8a04","#16a34a","#9333ea","#dc2626","#0f766e"];

/** Cheddar-orange sudden shift palette — keep in sync across volume + quality views */
export const SUDDEN_SHIFT_COLORS = {
  rise: {
    solid: "#f97316",
    gradStart: "#fdba74",
    gradEnd: "#f97316",
    gradStartAlpha: "rgba(253,186,116,0.95)",
    gradEndAlpha: "rgba(249,115,22,0.95)",
  },
  drop: {
    solid: "#ea580c",
    gradStart: "#fb923c",
    gradEnd: "#ea580c",
    gradStartAlpha: "rgba(251,146,60,0.95)",
    gradEndAlpha: "rgba(234,88,12,0.95)",
  },
};

export const DEFAULT_CHART_TYPES = {
  volumeOverTime:     "line",
  hourlyDistribution: "bar",
  classDistribution:  "bar",
  dayOfWeek:          "bar",
  classInterval:      "stackedBar",
  dirComparison:      "line",
};
