/**
 * MetroCount Export Utilities — v3
 *
 * Changes from v2:
 *   - Unified timestamp format: M/D/YYYY HH:MM (24-hr), midnight → 24:00 of prev day
 *   - Volume export from class files: derives volume by summing count_value per
 *     interval_start × direction when no native volume rows exist
 *   - PDF/DOCX/XLSX timestamp columns all route through toDisplayTime
 */

import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
  Table, TableRow, TableCell, WidthType, ImageRun,
  BorderStyle, ShadingType, AlignmentType,
} from "docx";
import * as XLSX from "xlsx";
import { fmtTs } from "./utils.js";

// ═══════════════════════════════════════════════════════════
// PALETTE
// ═══════════════════════════════════════════════════════════

const C = {
  primary:     [37,  99,  235],
  primaryDark: [29,  78,  216],
  dark:        [15,  23,  42 ],
  body:        [51,  65,  85 ],
  muted:       [100, 116, 139],
  subtle:      [148, 163, 184],
  surface:     [248, 250, 252],
  border:      [226, 232, 240],
  rowAlt:      [241, 245, 249],
  success:     [16,  185, 129],
  warning:     [245, 158, 11 ],
  amPeak:      [217, 119, 6  ],
  pmPeak:      [234, 88,  12 ],
  white:       [255, 255, 255],
};

const H = {
  primary:     "2563EB",
  primaryDark: "1D4ED8",
  dark:        "0F172A",
  body:        "334155",
  muted:       "64748B",
  surface:     "F8FAFC",
  border:      "E2E8F0",
  rowAlt:      "F1F5F9",
  success:     "10B981",
  warning:     "F59E0B",
  amPeak:      "D97706",
  pmPeak:      "EA580C",
  white:       "FFFFFF",
};

// ═══════════════════════════════════════════════════════════
// COLUMN DEFINITIONS
// ═══════════════════════════════════════════════════════════

const COLUMN_MAP = {
  interval_start: { header: "Timestamp",     value: (r) => r.interval_start },
  count_value:    { header: "Volume Count",  value: (r) => r.count_value    },
  movement:       { header: "Movement",      value: (r) => r.movement       },
  lane:           { header: "Lane",          value: (r) => r.lane           },
  date_key:       { header: "Date_Key",      value: (r) => r.date_key       },
  hour_interval:  { header: "Hour_Interval", value: (r) => r.hour_interval  },
  day_of_week:    { header: "Day_Of_Week",   value: (r) => r.day_of_week    },
  peak_period:    { header: "Peak_Period",   value: (r) => r.peak_period    },
  class_type:     { header: "Class_Type",    value: (r) => r.class_type     },
};

const ALL_COLS = Object.keys(COLUMN_MAP);

const MARGIN  = 40;
const INNER_W = 532;

// ═══════════════════════════════════════════════════════════
// TIMESTAMP FORMATTING
// ═══════════════════════════════════════════════════════════

/**
 * Unified display format: M/D/YYYY HH:MM (24-hr, no seconds).
 * Midnight is rendered as 00:00 on its actual calendar date so the
 * first interval of each day is never lost or shifted to the previous day.
 *
 * Examples:
 *   2025-11-17T07:30:00Z  →  "11/17/2025 07:30"
 *   2025-11-17T15:00:00Z  →  "11/17/2025 15:00"
 *   2025-11-20T00:00:00Z  →  "11/20/2025 00:00"  ← first interval of the day
 */
function toDisplayTime(ts) {
  if (!ts) return "";
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);

  const m  = dt.getUTCMonth() + 1;
  const d  = dt.getUTCDate();
  const y  = dt.getUTCFullYear();
  const hh = String(dt.getUTCHours()).padStart(2, "0");
  const mm = String(dt.getUTCMinutes()).padStart(2, "0");
  return `${m}/${d}/${y} ${hh}:${mm}`;
}

// ═══════════════════════════════════════════════════════════
// CORE UTILITIES
// ═══════════════════════════════════════════════════════════

function deriveRowFields(row) {
  const dt      = row?.interval_start ? new Date(row.interval_start) : null;
  const baseIso = dt && !Number.isNaN(dt.getTime()) ? dt.toISOString() : "";
  const dateKey      = baseIso ? baseIso.split("T")[0] : "";
  const hourInterval = baseIso ? baseIso.split("T")[1].substring(0, 5) : "";
  const dayOfWeek    = baseIso
    ? new Date(baseIso).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })
    : "";
  const peakPeriod =
    hourInterval >= "06:00" && hourInterval < "09:00" ? "AM Peak" :
    hourInterval >= "15:00" && hourInterval < "18:00" ? "PM Peak" : "Off-Peak";
  return {
    interval_start: baseIso,
    count_value:    Number.isFinite(Number(row?.count_value)) ? Number(row.count_value) : 0,
    movement:       row.movement   || "",
    lane:           row.lane       ?? "",
    date_key:       dateKey,
    hour_interval:  hourInterval,
    day_of_week:    dayOfWeek,
    peak_period:    peakPeriod,
    class_type:     Array.isArray(row?.types)
      ? row.types.join(",")
      : String(row?.class_type ?? ""),
  };
}

function fmtN(n) {
  return typeof n === "number" ? n.toLocaleString() : String(n ?? "—");
}

function escapeCsv(v) {
  const t = String(v ?? "");
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a   = Object.assign(document.createElement("a"), {
    href: url, download: filename, style: "display:none",
  });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function captureChartSnapshots(rootSelector = "#mc-analytics-report") {
  const root = document.querySelector(rootSelector);
  if (!root) return [];
  const snapshots = [];

  const forceLightStyles = (target) => {
    if (!target) return;
    const si = (el, prop, val) => el?.style?.setProperty(prop, val, "important");
    si(target, "background", "#ffffff");
    si(target, "color",      "#0f172a");
    si(target, "border-color", "#e2e8f0");
    target.querySelectorAll('[class*="bg-slate-9"],[class*="bg-slate-8"],[class*="bg-slate-7"]').forEach((el) => {
      si(el, "background",   "#ffffff");
      si(el, "color",        "#0f172a");
      si(el, "border-color", "#e2e8f0");
    });
    target.querySelectorAll('[class*="text-slate-"],[class*="text-white"]').forEach((el) => {
      si(el, "color", "#334155");
    });
    target.querySelectorAll("svg text").forEach((el) => si(el, "fill", "#334155"));
    target.querySelectorAll(".recharts-cartesian-axis line,.recharts-cartesian-axis path").forEach((el) => {
      si(el, "stroke", "#94a3b8");
    });
    target.querySelectorAll(".recharts-cartesian-grid line").forEach((el) => {
      si(el, "stroke", "#e2e8f0");
    });
    target.querySelectorAll("span").forEach((el) => {
      const c = String(el.style?.color || "").trim().toLowerCase();
      if (["#fff","#ffffff","white","rgb(255, 255, 255)"].includes(c)) {
        si(el, "color", "#0f172a");
      }
    });
  };

  const chartNodes = root.querySelectorAll("[data-mc-chart-export]");
  for (const [idx, node] of Array.from(chartNodes).entries()) {
    const exportId = `mc-export-${Date.now()}-${idx}`;
    node.setAttribute("data-mc-export-id", exportId);
    try {
      const canvas = await html2canvas(node, {
        backgroundColor: "#ffffff",
        scale:           2,
        logging:         false,
        useCORS:         true,
        onclone: (clonedDoc) => {
          const cloned = clonedDoc.querySelector(`[data-mc-export-id="${exportId}"]`);
          forceLightStyles(cloned);
        },
      });
      snapshots.push({
        label:   node.getAttribute("data-mc-chart-export") || "Chart",
        dataUrl: canvas.toDataURL("image/png"),
        width:   canvas.width,
        height:  canvas.height,
      });
    } catch { /* skip unrenderable charts */ }
    finally { node.removeAttribute("data-mc-export-id"); }
  }
  return snapshots;
}

function dataUrlToBytes(dataUrl) {
  const bin   = atob(dataUrl.split(",")[1] || "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function buildKpis(stats, report) {
  return [
    { label: "Total Vehicles",  value: fmtN(stats.total),     accent: C.primary },
    { label: "Avg / Interval",  value: fmtN(stats.avg),       accent: C.success },
    { label: "Peak Hour Count", value: fmtN(stats.peakCount), accent: C.warning },
    { label: "Filtered Rows",   value: fmtN(report.rowCount), accent: C.muted   },
  ];
}

function buildSummaryRows(stats, report) {
  const rows = [
    ["Source File",        report.fileName || "—"],
    ["Report Kind",        String(report.kind || "volume").toUpperCase()],
    ["Date Range",         stats.dateRange || "—"],
    ["Total Vehicles",     fmtN(stats.total)],
    ["Average / Interval", fmtN(stats.avg)],
    ["Peak Hour",          stats.peakLabel
      ? `${stats.peakLabel}  (${fmtN(stats.peakCount)} vehicles)` : "—"],
    ["Filtered Rows",      fmtN(report.rowCount)],
  ];
  if (report.dataQuality) {
    rows.push(["Validation Status", report.dataQuality.validationStatus ?? "PASSED"]);
    rows.push(["Quality Score",     report.dataQuality.qualityScore ?? 100]);
    rows.push(["Quality Issues",    String(report.dataQuality.totalIssues ?? 0)]);
  }
  return rows;
}

const sumCount  = (arr) => arr.reduce((s, r) => s + (r.count_value ?? 0), 0);
const meanCount = (arr) => arr.length ? Math.round(sumCount(arr) / arr.length) : 0;

// ═══════════════════════════════════════════════════════════
// VOLUME DERIVATION FROM CLASS DATA
// ═══════════════════════════════════════════════════════════

/**
 * Collapses class rows into synthetic volume rows by summing count_value
 * per (interval_start × __exportDirection / movement).
 *
 * This lets a "volume only" export work correctly when the source file
 * is a class-count file — volume is simply the row total across all FHWA classes.
 */
function deriveVolumeFromClassRows(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const ts  = String(row?.interval_start || "");
    const dir = String(row?.__exportDirection || row?.movement || "");
    const loc = String(row?.__exportLocation  || "");
    const key = `${ts}|${dir}|${loc}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        ...row,
        count_value: 0,
        // Strip class-specific fields so downstream volume builders
        // don't misclassify the row as class data
        types:      [],
        class_type: "",
      });
    }
    byKey.get(key).count_value += Number(row?.count_value) || 0;
  }
  return [...byKey.values()];
}

// ═══════════════════════════════════════════════════════════
// PDF — DRAWING PRIMITIVES
// ═══════════════════════════════════════════════════════════

const setFill = (doc, rgb) => doc.setFillColor(...rgb);
const setText = (doc, rgb) => doc.setTextColor(...rgb);
const setDraw = (doc, rgb) => doc.setDrawColor(...rgb);

function drawPdfHeader(doc, fileName) {
  const W = doc.internal.pageSize.getWidth();
  setFill(doc, C.primaryDark); doc.rect(0, 0, W, 4,  "F");
  setFill(doc, C.primary);     doc.rect(0, 4, W, 52, "F");
  setText(doc, C.white);
  doc.setFont("helvetica", "bold");   doc.setFontSize(17);
  doc.text("MetroCount Traffic Analytics", MARGIN, 30);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9);
  doc.text("Comprehensive Traffic Count Report", MARGIN, 43);
  const ts = `Generated ${new Date().toLocaleString()}`;
  doc.text(ts,       W - MARGIN, 30, { align: "right" });
  doc.text(fileName, W - MARGIN, 43, { align: "right" });
  return 68;
}

function drawKpiCards(doc, kpis, y) {
  const gap   = 8;
  const cardW = (INNER_W - gap * (kpis.length - 1)) / kpis.length;
  const cardH = 54;
  kpis.forEach(({ label, value, accent }, i) => {
    const x = MARGIN + i * (cardW + gap);
    setFill(doc, C.surface);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, "F");
    setDraw(doc, C.border);
    doc.setLineWidth(0.4);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, "S");
    setFill(doc, accent);
    doc.roundedRect(x, y, cardW, 3, 1.5, 1.5, "F");
    setText(doc, C.dark);
    doc.setFont("helvetica", "bold");   doc.setFontSize(15);
    doc.text(String(value), x + cardW / 2, y + 26, { align: "center" });
    setText(doc, C.muted);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
    doc.text(label.toUpperCase(), x + cardW / 2, y + 39, { align: "center" });
  });
  return y + cardH + 14;
}

function drawSection(doc, title, y) {
  const W = doc.internal.pageSize.getWidth();
  setText(doc, C.primary);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11);
  doc.text(title, MARGIN, y + 10);
  setDraw(doc, C.primary);
  doc.setLineWidth(1.2);
  doc.line(MARGIN, y + 14, W - MARGIN, y + 14);
  return y + 24;
}

function stampPdfFooters(doc, fileName) {
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const n = doc.internal.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    setDraw(doc, C.border);
    doc.setLineWidth(0.4);
    doc.line(MARGIN, H - 28, W - MARGIN, H - 28);
    setText(doc, C.subtle);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
    doc.text("NDS · MetroCount Traffic Analytics", MARGIN,      H - 16);
    doc.text(fileName,                              W / 2,      H - 16, { align: "center" });
    doc.text(`Page ${p} of ${n}`,                  W - MARGIN, H - 16, { align: "right"  });
  }
}

// ═══════════════════════════════════════════════════════════
// PDF — MAIN GENERATOR
// ═══════════════════════════════════════════════════════════

async function generatePdfReport({ normalized, fileName, stats, report, snapshots }) {
  const doc   = new jsPDF({ orientation: "portrait", unit: "pt", format: "letter" });
  const pageH = doc.internal.pageSize.getHeight();
  const footH = 46;

  const bump = (needed, y) => {
    if (y + needed > pageH - footH) { doc.addPage(); return MARGIN + 8; }
    return y;
  };

  let y = drawPdfHeader(doc, fileName);

  const kpis = buildKpis(stats, { ...report, rowCount: normalized.length });
  y = drawKpiCards(doc, kpis, y);

  y = drawSection(doc, "Report Summary", y);
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    theme:  "grid",
    head:   [["Field", "Value"]],
    body:   buildSummaryRows(stats, report),
    headStyles: {
      fillColor: C.primary, textColor: C.white,
      fontStyle: "bold", fontSize: 9, halign: "left",
    },
    columnStyles: {
      0: { cellWidth: 160, fontStyle: "bold", textColor: C.body },
      1: { textColor: C.body },
    },
    bodyStyles:         { fontSize: 9, textColor: C.body },
    alternateRowStyles: { fillColor: C.rowAlt },
    styles: { cellPadding: 5, lineColor: C.border, lineWidth: 0.4 },
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 18;

  if (report.dataQuality?.totalIssues > 0) {
    y = bump(28, y);
    setFill(doc, [254, 243, 199]);
    doc.roundedRect(MARGIN, y, INNER_W, 22, 3, 3, "F");
    setText(doc, [120, 53, 15]);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9);
    doc.text(
      `⚠  Data Quality: ${report.dataQuality.validationStatus ?? "WARNING"}` +
      `  ·  ${report.dataQuality.totalIssues} issue(s) detected`,
      MARGIN + 10, y + 14,
    );
    y += 32;
  }

  if (snapshots.length) {
    y = bump(40, y);
    y = drawSection(doc, "Charts & Visualisations", y);
    for (const snap of snapshots) {
      const imgW = INNER_W;
      const imgH = Math.min(imgW * (snap.height / snap.width), 260);
      y = bump(imgH + 32, y);
      setText(doc, C.body);
      doc.setFont("helvetica", "bold"); doc.setFontSize(9);
      doc.text(snap.label, MARGIN, y);
      y += 11;
      setFill(doc, C.surface); doc.rect(MARGIN, y, imgW, imgH, "F");
      setDraw(doc, C.border);  doc.setLineWidth(0.4);
      doc.rect(MARGIN, y, imgW, imgH, "S");
      doc.addImage(snap.dataUrl, "PNG", MARGIN + 2, y + 2, imgW - 4, imgH - 4);
      y += imgH + 16;
    }
  }

  const rowLimit   = 500;
  const tableTitle = normalized.length > rowLimit
    ? `Traffic Data  ·  First ${rowLimit} of ${fmtN(normalized.length)} rows`
    : `Traffic Data  ·  ${fmtN(normalized.length)} rows`;

  y = bump(60, y);
  y = drawSection(doc, tableTitle, y);

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    theme:  "striped",
    head:   [["Timestamp", "Date", "Time", "Day of Week", "Period", "Movement", "Lane", "Count"]],
    body:   normalized.slice(0, rowLimit).map((r) => [
      // Use toDisplayTime for consistent M/D/YYYY HH:MM format
      toDisplayTime(r.interval_start),
      r.date_key,
      r.hour_interval,
      r.day_of_week,
      r.peak_period,
      r.movement || "—",
      r.lane ? String(r.lane) : "—",
      fmtN(r.count_value),
    ]),
    headStyles: {
      fillColor: C.dark, textColor: C.white,
      fontStyle: "bold", fontSize: 8,
    },
    bodyStyles:         { fontSize: 7.5, textColor: C.body },
    alternateRowStyles: { fillColor: C.rowAlt },
    columnStyles: {
      0: { cellWidth: 106 },
      1: { cellWidth: 62  },
      2: { cellWidth: 38  },
      3: { cellWidth: 72  },
      4: { cellWidth: 52  },
      5: { cellWidth: 60  },
      6: { cellWidth: 34  },
      7: { cellWidth: "auto", halign: "right" },
    },
    styles: {
      cellPadding: 3.5,
      lineColor:   C.border,
      lineWidth:   0.3,
      overflow:    "ellipsize",
    },
    willDrawCell(data) {
      if (data.section !== "body" || data.column.index !== 4) return;
      const v = String(data.cell.raw ?? "");
      if (v === "AM Peak") {
        data.cell.styles.textColor = C.amPeak;
        data.cell.styles.fontStyle = "bold";
      } else if (v === "PM Peak") {
        data.cell.styles.textColor = C.pmPeak;
        data.cell.styles.fontStyle = "bold";
      }
    },
  });

  stampPdfFooters(doc, fileName);
  doc.save(`${fileName}.pdf`);
}

// ═══════════════════════════════════════════════════════════
// DOCX — BUILDING BLOCKS
// ═══════════════════════════════════════════════════════════

const border    = (color = H.border, size = 4) => ({ style: BorderStyle.SINGLE, size, color });
const allBorders = (color = H.border) => ({
  top: border(color), bottom: border(color),
  left: border(color), right: border(color),
});

function dxHeaderCell(text, widthDxa) {
  return new TableCell({
    width:   widthDxa ? { size: widthDxa, type: WidthType.DXA } : undefined,
    shading: { fill: H.primary, type: ShadingType.CLEAR, color: "auto" },
    borders: allBorders(H.primaryDark),
    children: [new Paragraph({
      alignment: AlignmentType.LEFT,
      children:  [new TextRun({ text, bold: true, color: H.white, size: 18 })],
    })],
  });
}

function dxBodyCell(text, isAlt = false, opts = {}) {
  return new TableCell({
    shading: isAlt ? { fill: H.rowAlt, type: ShadingType.CLEAR, color: "auto" } : undefined,
    borders: allBorders(),
    children: [new Paragraph({
      alignment: opts.align === "right" ? AlignmentType.RIGHT : AlignmentType.LEFT,
      children: [new TextRun({
        text:  String(text ?? "—"),
        size:  18,
        bold:  opts.bold  ?? false,
        color: opts.color ?? H.body,
      })],
    })],
  });
}

function dxKpiTable(kpis) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: kpis.map((k) => dxHeaderCell(k.label)) }),
      new TableRow({
        children: kpis.map((k) => new TableCell({
          shading: { fill: H.surface, type: ShadingType.CLEAR, color: "auto" },
          borders: allBorders(),
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children:  [new TextRun({ text: String(k.value), bold: true, size: 28, color: H.primary })],
          })],
        })),
      }),
    ],
  });
}

function dxSummaryTable(rows) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: [dxHeaderCell("Field"), dxHeaderCell("Value")] }),
      ...rows.map(([f, v], i) => new TableRow({
        children: [
          dxBodyCell(f, i % 2 === 1, { bold: true }),
          dxBodyCell(v, i % 2 === 1),
        ],
      })),
    ],
  });
}

function dxDataTable(normalized, maxRows = 500) {
  const heads     = ["Timestamp", "Date", "Interval", "Day of Week", "Period", "Movement", "Lane", "Count"];
  const peakColor = (p) =>
    p === "AM Peak" ? H.amPeak : p === "PM Peak" ? H.pmPeak : H.muted;

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: heads.map((h) => dxHeaderCell(h)) }),
      ...normalized.slice(0, maxRows).map((r, i) => new TableRow({
        children: [
          // Use toDisplayTime for consistent format in DOCX too
          dxBodyCell(toDisplayTime(r.interval_start), i % 2 === 1),
          dxBodyCell(r.date_key,              i % 2 === 1),
          dxBodyCell(r.hour_interval,         i % 2 === 1),
          dxBodyCell(r.day_of_week,           i % 2 === 1),
          dxBodyCell(r.peak_period,           i % 2 === 1, {
            color: peakColor(r.peak_period),
            bold:  r.peak_period !== "Off-Peak",
          }),
          dxBodyCell(r.movement || "—",       i % 2 === 1),
          dxBodyCell(r.lane ? String(r.lane) : "—", i % 2 === 1),
          dxBodyCell(fmtN(r.count_value),     i % 2 === 1, { align: "right" }),
        ],
      })),
    ],
  });
}

const dxH1 = (text) => new Paragraph({
  heading: HeadingLevel.HEADING_1,
  spacing: { before: 0, after: 120 },
  children: [new TextRun({ text, bold: true, color: H.primary, size: 36 })],
});

const dxH2 = (text) => new Paragraph({
  heading: HeadingLevel.HEADING_2,
  spacing: { before: 280, after: 120 },
  children: [new TextRun({ text, bold: true, color: H.primaryDark, size: 26 })],
});

const dxSpacer = () => new Paragraph({ spacing: { after: 200 }, children: [new TextRun("")] });

// ═══════════════════════════════════════════════════════════
// DOCX — MAIN GENERATOR
// ═══════════════════════════════════════════════════════════

async function generateDocxReport({ normalized, fileName, stats, report, snapshots }) {
  const kpis       = buildKpis(stats, { ...report, rowCount: normalized.length });
  const sRows      = buildSummaryRows(stats, report);
  const rowLimit   = 500;
  const tableTitle = normalized.length > rowLimit
    ? `Traffic Data — First ${rowLimit} of ${fmtN(normalized.length)} rows`
    : `Traffic Data — ${fmtN(normalized.length)} rows`;

  const children = [
    dxH1("MetroCount Traffic Analytics Report"),
    new Paragraph({
      spacing: { after: 200 },
      children: [new TextRun({
        text:    `Generated ${new Date().toLocaleString()}  ·  ${fileName}`,
        italics: true, color: H.muted, size: 18,
      })],
    }),
    dxH2("Key Performance Indicators"),
    dxKpiTable(kpis),
    dxSpacer(),
    dxH2("Report Summary"),
    dxSummaryTable(sRows),
    dxSpacer(),
  ];

  if (report.dataQuality) {
    const status   = report.dataQuality.validationStatus ?? "PASSED";
    const issues   = report.dataQuality.totalIssues ?? 0;
    const hasIssue = issues > 0;
    children.push(dxH2("Data Quality"));
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ children: [dxHeaderCell("Status"), dxHeaderCell("Issues Detected")] }),
        new TableRow({
          children: [
            new TableCell({
              shading: { fill: hasIssue ? "FEF3C7" : "ECFDF5", type: ShadingType.CLEAR, color: "auto" },
              borders: allBorders(),
              children: [new Paragraph({
                children: [new TextRun({
                  text: status, bold: true, size: 20,
                  color: hasIssue ? H.amPeak : H.success,
                })],
              })],
            }),
            new TableCell({
              borders: allBorders(),
              children: [new Paragraph({
                children: [new TextRun({ text: String(issues), size: 20, color: H.body })],
              })],
            }),
          ],
        }),
      ],
    }));
    children.push(dxSpacer());
  }

  if (snapshots.length) {
    children.push(dxH2("Charts & Visualisations"));
    for (const s of snapshots) {
      children.push(new Paragraph({
        spacing: { before: 160, after: 80 },
        children: [new TextRun({ text: s.label, bold: true, color: H.body, size: 20 })],
      }));
      const tw = 520;
      const th = Math.round((s.height / s.width) * tw);
      children.push(new Paragraph({
        spacing: { after: 240 },
        children: [new ImageRun({
          data: dataUrlToBytes(s.dataUrl),
          transformation: { width: tw, height: th },
          type: "png",
        })],
      }));
    }
    children.push(dxSpacer());
  }

  children.push(dxH2(tableTitle));
  children.push(dxDataTable(normalized, rowLimit));
  children.push(dxSpacer());

  const doc = new Document({
    creator:     "NDS MetroCount Analytics",
    title:       `Traffic Report — ${fileName}`,
    description: "MetroCount comprehensive traffic analytics export",
    styles: {
      default: { document: { run: { font: "Calibri", size: 20 } } },
    },
    sections: [{ children }],
  });

  downloadBlob(await Packer.toBlob(doc), `${fileName}.docx`);
}

// ═══════════════════════════════════════════════════════════
// CSV / XLSX — STRUCTURED TABLE BUILDERS
// ═══════════════════════════════════════════════════════════

function directionLabelFromMovement(movement) {
  const m = String(movement || "").toUpperCase();
  if (!m) return "";
  if (m.includes("E")) return "ET";
  if (m.includes("W")) return "WT";
  if (m.includes("N")) return "NT";
  if (m.includes("S")) return "ST";
  return m;
}

function parseFhwaIndex(row) {
  const firstType = String(row?.types?.[0] || row?.class_type || "").toUpperCase();
  const matched   = firstType.match(/FHWA\s*([1-9]|1[0-3])/);
  if (!matched) return null;
  const n = Number(matched[1]);
  return Number.isFinite(n) ? n : null;
}

function boundTokenToMovementCol(token) {
  const t = String(token || "").trim().toUpperCase();
  if (t === "EB" || t === "ET") return "ET";
  if (t === "WB" || t === "WT") return "WT";
  if (t === "NB" || t === "NT") return "NT";
  if (t === "SB" || t === "ST") return "ST";
  return directionLabelFromMovement(t) || t;
}

function movementColForRow(row) {
  const tagged = String(row?.__exportDirection || "").trim().toUpperCase();
  if (tagged) return boundTokenToMovementCol(tagged);
  return directionLabelFromMovement(row?.movement) || "";
}

function sortDirectionKeys(keys) {
  const order = ["EB","WB","NB","SB","ET","WT","NT","ST","DIR1","DIR2"];
  return [...keys].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function sortMovementCols(cols) {
  const order = ["ET","WT","NT","ST"];
  return [...new Set(cols.filter(Boolean))].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function buildProjectMetadata(report, locOverride = null) {
  const projectId = String(report?.projectId || "").trim() || "—";
  const locId     = String(locOverride ?? report?.locId ?? "").trim() || "—";
  return [["Project ID & Loc", `${projectId}-${locId}`]];
}

function tableToSheetAoa(metadata, table) {
  return [...metadata, table.headers, ...table.dataRows, table.totalRow];
}

function sanitizeSheetName(name) {
  const cleaned = String(name || "Sheet")
    .replace(/[\\/*?:[\]]/g, "")
    .trim()
    .slice(0, 31);
  return cleaned || "Sheet";
}

// ─── Class table ───────────────────────────────────────────

function buildClassTable(rows) {
  const byTime    = new Map();
  const colTotals = new Array(13).fill(0);
  let grandTotal  = 0;

  for (const row of rows) {
    const ts      = String(row?.interval_start || "");
    const timeKey = toDisplayTime(ts);
    if (!timeKey) continue;
    if (!byTime.has(ts)) {
      byTime.set(ts, { displayTime: timeKey, counts: new Array(13).fill(0), total: 0 });
    }
    const entry = byTime.get(ts);
    const count = Number(row?.count_value) || 0;
    const fhwaIndex = parseFhwaIndex(row);
    if (fhwaIndex && fhwaIndex >= 1 && fhwaIndex <= 13) {
      entry.counts[fhwaIndex - 1] += count;
      colTotals[fhwaIndex - 1]    += count;
    }
    entry.total += count;
    grandTotal  += count;
  }

  const headers  = ["TIME", ...Array.from({ length: 13 }, (_, i) => `FHWA${i + 1}`), "TOTAL"];
  const dataRows = [...byTime.entries()]
    .sort(([a], [b]) => +new Date(a) - +new Date(b))
    .map(([, e]) => [e.displayTime, ...e.counts, e.total]);
  const totalRow = ["Total", ...colTotals, grandTotal];
  return { headers, dataRows, totalRow };
}

// ─── Volume tables ─────────────────────────────────────────

function buildVolumeTableSingleDirection(rows, movementCol) {
  const col = movementCol || "Count";
  let colTotal = 0, grandTotal = 0;
  const byTime = new Map();

  for (const row of rows) {
    const ts      = String(row?.interval_start || "");
    const timeKey = toDisplayTime(ts);
    if (!timeKey) continue;
    if (!byTime.has(ts)) byTime.set(ts, { displayTime: timeKey, count: 0 });
    const count = Number(row?.count_value) || 0;
    byTime.get(ts).count += count;
    colTotal   += count;
    grandTotal += count;
  }

  const headers  = ["TIME", col, "Total"];
  const dataRows = [...byTime.entries()]
    .sort(([a], [b]) => +new Date(a) - +new Date(b))
    .map(([, e]) => [e.displayTime, e.count, e.count]);
  const totalRow = ["Total", colTotal, grandTotal];
  return { headers, dataRows, totalRow };
}

function buildVolumeTableForFile(rows) {
  const movementLabels = sortMovementCols(rows.map((row) => movementColForRow(row)));
  const labels         = movementLabels.length ? movementLabels : ["Count"];
  const colTotals      = Object.fromEntries(labels.map((l) => [l, 0]));
  let grandTotal       = 0;
  const byTime         = new Map();

  for (const row of rows) {
    const ts      = String(row?.interval_start || "");
    const timeKey = toDisplayTime(ts);
    if (!timeKey) continue;
    if (!byTime.has(ts)) byTime.set(ts, { displayTime: timeKey, byDir: Object.create(null), total: 0 });
    const entry       = byTime.get(ts);
    const count       = Number(row?.count_value) || 0;
    const dirLabel    = movementColForRow(row);
    const targetLabel = labels.includes(dirLabel) ? dirLabel : labels[0];
    entry.byDir[targetLabel] = (entry.byDir[targetLabel] || 0) + count;
    colTotals[targetLabel]  += count;
    entry.total += count;
    grandTotal  += count;
  }

  const headers  = ["TIME", ...labels, "Total"];
  const dataRows = [...byTime.entries()]
    .sort(([a], [b]) => +new Date(a) - +new Date(b))
    .map(([, e]) => [e.displayTime, ...labels.map((l) => e.byDir[l] || 0), e.total]);
  const totalRow = ["Total", ...labels.map((l) => colTotals[l] || 0), grandTotal];
  return { headers, dataRows, totalRow };
}

function buildVolumeTotalsTable(rows, movementCols) {
  const labels     = sortMovementCols(movementCols);
  const effective  = labels.length ? labels : ["Count"];
  const colTotals  = Object.fromEntries(effective.map((l) => [l, 0]));
  let grandTotal   = 0;
  const byTime     = new Map();

  for (const row of rows) {
    const ts      = String(row?.interval_start || "");
    const timeKey = toDisplayTime(ts);
    if (!timeKey) continue;
    if (!byTime.has(ts)) byTime.set(ts, { displayTime: timeKey, byDir: Object.create(null), total: 0 });
    const entry       = byTime.get(ts);
    const count       = Number(row?.count_value) || 0;
    const dirLabel    = movementColForRow(row);
    const targetLabel = effective.includes(dirLabel) ? dirLabel : effective[0];
    entry.byDir[targetLabel] = (entry.byDir[targetLabel] || 0) + count;
    colTotals[targetLabel]  += count;
    entry.total += count;
    grandTotal  += count;
  }

  const headers  = ["TIME", ...effective, "Total"];
  const dataRows = [...byTime.entries()]
    .sort(([a], [b]) => +new Date(a) - +new Date(b))
    .map(([, e]) => [e.displayTime, ...effective.map((l) => e.byDir[l] || 0), e.total]);
  const totalRow = ["Total", ...effective.map((l) => colTotals[l] || 0), grandTotal];
  return { headers, dataRows, totalRow };
}

// ═══════════════════════════════════════════════════════════
// STRUCTURED EXPORT ORCHESTRATOR
// ═══════════════════════════════════════════════════════════

/**
 * Returns whether a row originated from a class file (has a parseable FHWA index).
 * Rows that were derived via deriveVolumeFromClassRows will have types:[] and
 * class_type:"" so they correctly read as "volume" here.
 */
const rowKind = (row) => (parseFhwaIndex(row) ? "class" : "volume");

/**
 * When the requested export kind is "volume" but the file only contains class
 * rows, derive synthetic volume rows rather than returning nothing.
 */
function resolveKindRows(rows, exportKind) {
  if (exportKind === "all") return rows;

  const filtered = rows.filter((row) => rowKind(row) === exportKind);
  if (filtered.length > 0) return filtered;

  // Fallback: derive volume from class data
  if (exportKind === "volume") {
    const classRows = rows.filter((row) => rowKind(row) === "class");
    if (classRows.length > 0) return deriveVolumeFromClassRows(classRows);
  }

  return [];
}

function tableForKind(kind, tableRows) {
  return kind === "class"
    ? buildClassTable(tableRows)
    : buildVolumeTableForFile(tableRows);
}

function locationKeyFromRow(row, report) {
  return String(row?.__exportLocation ?? row?.loc_index ?? report?.locId ?? "").trim() || "Unknown";
}

function buildDirectionMap(sourceRows) {
  const byDir = new Map();
  for (const row of sourceRows) {
    const key = String(row?.__exportDirection || "").trim().toUpperCase();
    if (!key) continue;
    if (!byDir.has(key)) byDir.set(key, []);
    byDir.get(key).push(row);
  }
  return byDir;
}

function effectiveKindRows(rows, targetKind) {
  const kindRows = rows.filter((row) => rowKind(row) === targetKind);
  if (targetKind === "volume" && kindRows.length === 0) {
    return deriveVolumeFromClassRows(rows.filter((row) => rowKind(row) === "class"));
  }
  return kindRows;
}

function rowsForExportKind(rows, exportKind, targetKind = null) {
  if (exportKind === "all") return effectiveKindRows(rows, targetKind);
  return resolveKindRows(rows, exportKind);
}

function directionKeysFromRows(sourceRows) {
  return sortDirectionKeys([...buildDirectionMap(sourceRows).keys()]);
}

function totalsTableForKind(kindFilteredRows, movementCols, kind) {
  return kind === "class"
    ? buildClassTable(kindFilteredRows)
    : buildVolumeTotalsTable(kindFilteredRows, movementCols);
}

/** Project grand total: all locations, chronological by timestamp. */
function buildProjectGrandTotalTable(rows, kind) {
  const sorted = [...rows].sort((a, b) => {
    const diff = +new Date(a.interval_start || 0) - +new Date(b.interval_start || 0);
    if (diff !== 0) return diff;
    const locDiff = locationKeyFromRow(a).localeCompare(locationKeyFromRow(b));
    if (locDiff !== 0) return locDiff;
    return String(a.__exportDirection || a.movement || "").localeCompare(String(b.__exportDirection || b.movement || ""));
  });

  if (kind === "class") {
    const byTimeLoc = new Map();
    const colTotals = new Array(13).fill(0);
    let grandTotal = 0;

    for (const row of sorted) {
      const ts = String(row?.interval_start || "");
      const timeKey = toDisplayTime(ts);
      if (!timeKey) continue;
      const loc = locationKeyFromRow(row);
      const mapKey = `${ts}|${loc}`;
      if (!byTimeLoc.has(mapKey)) {
        byTimeLoc.set(mapKey, { sortTs: ts, displayTime: timeKey, location: loc, counts: new Array(13).fill(0), total: 0 });
      }
      const entry = byTimeLoc.get(mapKey);
      const count = Number(row?.count_value) || 0;
      const fhwaIndex = parseFhwaIndex(row);
      if (fhwaIndex && fhwaIndex >= 1 && fhwaIndex <= 13) {
        entry.counts[fhwaIndex - 1] += count;
        colTotals[fhwaIndex - 1] += count;
      }
      entry.total += count;
      grandTotal += count;
    }

    const headers = ["TIME", "Location", ...Array.from({ length: 13 }, (_, i) => `FHWA${i + 1}`), "TOTAL"];
    const dataRows = [...byTimeLoc.values()]
      .sort((a, b) => {
        const diff = +new Date(a.sortTs || 0) - +new Date(b.sortTs || 0);
        if (diff !== 0) return diff;
        return String(a.location || "").localeCompare(String(b.location || ""));
      })
      .map((entry) => [
      entry.displayTime,
      entry.location,
      ...entry.counts,
      entry.total,
    ]);
    return { headers, dataRows, totalRow: ["Total", "ALL", ...colTotals, grandTotal] };
  }

  const movementLabels = sortMovementCols(sorted.map((row) => movementColForRow(row)));
  const labels = movementLabels.length ? movementLabels : ["Count"];
  const colTotals = Object.fromEntries(labels.map((label) => [label, 0]));
  let grandTotal = 0;
  const byTimeLoc = new Map();

  for (const row of sorted) {
    const ts = String(row?.interval_start || "");
    const timeKey = toDisplayTime(ts);
    if (!timeKey) continue;
    const loc = locationKeyFromRow(row);
    const mapKey = `${ts}|${loc}`;
    if (!byTimeLoc.has(mapKey)) {
      byTimeLoc.set(mapKey, { sortTs: ts, displayTime: timeKey, location: loc, byDir: Object.create(null), total: 0 });
    }
    const entry = byTimeLoc.get(mapKey);
    const count = Number(row?.count_value) || 0;
    const dirLabel = movementColForRow(row);
    const targetLabel = labels.includes(dirLabel) ? dirLabel : labels[0];
    entry.byDir[targetLabel] = (entry.byDir[targetLabel] || 0) + count;
    colTotals[targetLabel] += count;
    entry.total += count;
    grandTotal += count;
  }

  const headers = ["TIME", "Location", ...labels, "Total"];
  const dataRows = [...byTimeLoc.values()]
    .sort((a, b) => {
      const diff = +new Date(a.sortTs || 0) - +new Date(b.sortTs || 0);
      if (diff !== 0) return diff;
      return String(a.location || "").localeCompare(String(b.location || ""));
    })
    .map((entry) => [
    entry.displayTime,
    entry.location,
    ...labels.map((label) => entry.byDir[label] || 0),
    entry.total,
  ]);
  return {
    headers,
    dataRows,
    totalRow: ["Total", "ALL", ...labels.map((label) => colTotals[label] || 0), grandTotal],
  };
}

/**
 * Per-direction worksheets + one totals sheet (same layout as all-directions scope).
 * Optional locationKey prefixes sheet names for all-locations nesting.
 */
function buildDirectionBreakdownSheets({
  rows,
  kind,
  metadata,
  locationKey = null,
  totalsLabel = "Totals",
  kindSuffix = "",
}) {
  const sheets = [];
  const byDirection = buildDirectionMap(rows);
  const directionKeys = sortDirectionKeys([...byDirection.keys()]);
  const movementCols = directionKeys.map((k) => boundTokenToMovementCol(k));
  const locPrefix = locationKey ? `${sanitizeSheetName(locationKey)}_` : "";

  if (!rows.length) return sheets;

  if (directionKeys.length >= 1) {
    for (const key of directionKeys) {
      const dr = byDirection.get(key) || [];
      const movementCol = boundTokenToMovementCol(key);
      const table = kind === "class"
        ? buildClassTable(dr)
        : buildVolumeTableSingleDirection(dr, movementCol);
      sheets.push({
        name: sanitizeSheetName(`${locPrefix}${key}${kindSuffix}`),
        aoa: tableToSheetAoa(metadata, table),
      });
    }
    sheets.push({
      name: sanitizeSheetName(`${locPrefix}${totalsLabel}${kindSuffix}`),
      aoa: tableToSheetAoa(metadata, totalsTableForKind(rows, movementCols, kind)),
    });
    return sheets;
  }

  sheets.push({
    name: sanitizeSheetName(`${locPrefix}${totalsLabel}${kindSuffix}`),
    aoa: tableToSheetAoa(metadata, tableForKind(kind, rows)),
  });
  return sheets;
}

function buildAllLocationsExportSheets(rows, report, exportKind) {
  const byLocation = new Map();
  for (const row of rows) {
    const locationKey = locationKeyFromRow(row, report);
    if (!byLocation.has(locationKey)) byLocation.set(locationKey, []);
    byLocation.get(locationKey).push(row);
  }
  const locationKeys = [...byLocation.keys()].sort((a, b) => a.localeCompare(b));
  const sheets = [];

  const targetKinds = exportKind === "all" ? ["class", "volume"] : [exportKind];

  for (const targetKind of targetKinds) {
    const projectKindRows = rowsForExportKind(rows, exportKind, targetKind);
    if (!projectKindRows.length) continue;

    const kindSuffix = exportKind === "all" ? `_${targetKind.toUpperCase()}` : "";
    const projectTotalsLabel = exportKind === "all" ? "Totals" : "Totals";

    for (const locationKey of locationKeys) {
      const locationRows = rowsForExportKind(byLocation.get(locationKey) || [], exportKind, targetKind);
      if (!locationRows.length) continue;
      sheets.push(...buildDirectionBreakdownSheets({
        rows: locationRows,
        kind: targetKind,
        metadata: buildProjectMetadata(report, locationKey),
        locationKey,
        totalsLabel: "Totals",
        kindSuffix,
      }));
    }

    sheets.push({
      name: sanitizeSheetName(exportKind === "all" ? `${projectTotalsLabel}_${targetKind.toUpperCase()}` : projectTotalsLabel),
      aoa: tableToSheetAoa(
        buildProjectMetadata(report, "ALL"),
        buildProjectGrandTotalTable(projectKindRows, targetKind),
      ),
    });
  }

  return sheets;
}

function buildAllDirectionsExportSheets(rows, report, exportKind, metadata) {
  const sheets = [];
  const targetKinds = exportKind === "all" ? ["class", "volume"] : [exportKind];

  for (const targetKind of targetKinds) {
    const kindFilteredRows = rowsForExportKind(rows, exportKind, targetKind);
    if (!kindFilteredRows.length) continue;

    const kindSuffix = exportKind === "all" ? `_${targetKind.toUpperCase()}` : "";
    const totalsLabel = exportKind === "all" ? "Totals" : "Totals";

    sheets.push(...buildDirectionBreakdownSheets({
      rows: kindFilteredRows,
      kind: targetKind,
      metadata,
      totalsLabel,
      kindSuffix,
    }));
  }

  return sheets;
}

function buildStructuredExport(inputRows, report) {
  const kind     = String(report?.kind || "volume").toLowerCase();
  const rows     = Array.isArray(inputRows) ? inputRows : [];
  const metadata = buildProjectMetadata(report);
  const exportAllDirections = !!report?.exportAllDirections;
  const exportAllLocations  = !!report?.exportAllLocations;
  const exportKind          = String(report?.exportKind || kind).toLowerCase();

  // ── All-locations scope (nested: loc → direction → loc total → project total) ──
  if (exportAllLocations) {
    const sheets = buildAllLocationsExportSheets(rows, report, exportKind);
    if (sheets.length) return { useMultiSheet: true, sheets };
  }

  // ── All-directions scope ────────────────────────────────────
  if (exportAllDirections) {
    const sheets = buildAllDirectionsExportSheets(rows, report, exportKind, metadata);
    if (sheets.length) return { useMultiSheet: true, sheets };
  }

  // ── Single-file fallback ────────────────────────────────────
  const fallbackKind    = exportKind === "all" ? kind : exportKind;
  const fallbackRows    = resolveKindRows(rows, fallbackKind);
  const totalsTable     = tableForKind(fallbackKind, fallbackRows);

  return {
    useMultiSheet: false,
    sheets: [{ name: "Totals", aoa: tableToSheetAoa(metadata, totalsTable) }],
  };
}

// ═══════════════════════════════════════════════════════════
// XLSX — STRUCTURED REPORT (CSV/XLSX structured tables)
// ═══════════════════════════════════════════════════════════

function generateStructuredXlsxReport({ fileName, inputRows, report }) {
  const { sheets } = buildStructuredExport(inputRows, report);
  const wb         = XLSX.utils.book_new();
  const usedNames  = new Set();

  for (const sheet of sheets) {
    let sheetName = sanitizeSheetName(sheet.name);
    let suffix    = 2;
    while (usedNames.has(sheetName)) {
      const base = sanitizeSheetName(sheet.name).slice(0, 28);
      sheetName  = sanitizeSheetName(`${base}_${suffix}`);
      suffix    += 1;
    }
    usedNames.add(sheetName);
    const ws = XLSX.utils.aoa_to_sheet(sheet.aoa);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(
    new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `${fileName}.xlsx`,
  );
}

function stringifyCsvRows(aoa) {
  return aoa.map((row) => row.map((cell) => escapeCsv(cell)).join(",")).join("\n");
}

// ═══════════════════════════════════════════════════════════
// CSV — MAIN GENERATOR
// ═══════════════════════════════════════════════════════════

function generateCsvReport({ inputRows, normalized, fileName, stats, report, selectedCols, includeMetadata, includeStats }) {
  const kind = String(report?.kind || "volume").toLowerCase();
  if (kind === "volume" || kind === "class") {
    const structured = buildStructuredExport(inputRows, report);
    if (structured.useMultiSheet) {
      generateStructuredXlsxReport({ fileName, inputRows, report });
      return;
    }
    downloadBlob(
      new Blob([stringifyCsvRows(structured.sheets[0].aoa)], { type: "text/csv;charset=utf-8;" }),
      `${fileName}.csv`,
    );
    return;
  }

  // Generic fallback (non-volume / non-class raw export)
  const cols    = (Array.isArray(selectedCols) ? selectedCols : ALL_COLS).filter((k) => COLUMN_MAP[k]);
  const safeCols = cols.length ? cols : ALL_COLS;
  const headers  = safeCols.map((k) => COLUMN_MAP[k].header).join(",");
  const lines    = normalized.map((r) =>
    safeCols.map((k) => escapeCsv(COLUMN_MAP[k].value(r))).join(","),
  );

  const bar = "# " + "═".repeat(54);
  let out   = "";

  if (includeMetadata) {
    out = [
      bar,
      "# METROCOUNT TRAFFIC DATA EXPORT",
      bar,
      `# Source File     : ${report.fileName || "—"}`,
      `# Report Kind     : ${String(report.kind || "volume").toUpperCase()}`,
      `# Generated       : ${new Date().toISOString()}`,
      `# Date Range      : ${stats.dateRange || "—"}`,
      `# Total Vehicles  : ${fmtN(stats.total)}`,
      `# Avg / Interval  : ${fmtN(stats.avg)}`,
      `# Peak Hour       : ${stats.peakLabel || "—"}`,
      `# Peak Hour Count : ${fmtN(stats.peakCount)}`,
      `# Filtered Rows   : ${normalized.length}`,
      `# Columns         : ${safeCols.join(", ")}`,
      bar,
      "",
    ].join("\n");
  }

  out += [headers, ...lines].join("\n");

  if (includeStats) {
    out += [
      "",
      "",
      "# ── Summary Statistics " + "─".repeat(31),
      `# Total Vehicles   : ${fmtN(stats.total ?? 0)}`,
      `# Avg / Interval   : ${fmtN(stats.avg ?? 0)}`,
      `# Peak Hour        : ${stats.peakLabel ?? "—"}`,
      `# Peak Hour Count  : ${fmtN(stats.peakCount ?? 0)}`,
      `# Date Range       : ${stats.dateRange ?? "—"}`,
      "# " + "─".repeat(54),
    ].join("\n");
  }

  downloadBlob(
    new Blob([out], { type: "text/csv;charset=utf-8;" }),
    `${fileName}.csv`,
  );
}

// ═══════════════════════════════════════════════════════════
// EXCEL — FULL 5-SHEET WORKBOOK
// ═══════════════════════════════════════════════════════════

function xlsColWidths(rows, headers) {
  return headers.map((h, i) => ({
    wch: Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length), 8) + 2,
  }));
}

function generateExcelReport({ normalized, fileName, stats, report }) {
  const wb = XLSX.utils.book_new();
  wb.Props = {
    Title:       `Traffic Report — ${fileName}`,
    Author:      "NDS MetroCount Analytics",
    CreatedDate: new Date(),
  };

  // ── Sheet 1: Executive Summary ─────────────────────────────
  const kpis  = buildKpis(stats, { ...report, rowCount: normalized.length });
  const sRows = buildSummaryRows(stats, report);

  const summaryAoa = [
    ["MetroCount Traffic Analytics Report"],
    [`Source: ${report.fileName || "—"}  ·  Generated: ${new Date().toLocaleString()}`],
    [],
    ["KEY PERFORMANCE INDICATORS"],
    kpis.map((k) => k.label),
    kpis.map((k) => k.value),
    [],
    ["REPORT SUMMARY"],
    ["Field", "Value"],
    ...sRows,
  ];
  if (report.dataQuality) {
    summaryAoa.push(
      [],
      ["DATA QUALITY"],
      ["Validation Status", "Issues Detected"],
      [report.dataQuality.validationStatus ?? "PASSED", report.dataQuality.totalIssues ?? 0],
    );
  }
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary["!cols"] = [{ wch: 30 }, { wch: 50 }, { wch: 20 }, { wch: 20 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");

  // ── Sheet 2: Full Traffic Data ─────────────────────────────
  // Use toDisplayTime for the timestamp column for consistent format
  const dataHeaders = ["Timestamp", ...ALL_COLS.slice(1).map((k) => COLUMN_MAP[k].header)];
  const dataRows    = normalized.map((r) => [
    toDisplayTime(r.interval_start),
    ...ALL_COLS.slice(1).map((k) => COLUMN_MAP[k].value(r)),
  ]);

  const wsData = XLSX.utils.aoa_to_sheet([dataHeaders, ...dataRows]);
  wsData["!cols"] = xlsColWidths(dataRows, dataHeaders);
  XLSX.utils.book_append_sheet(wb, wsData, "Traffic Data");

  // ── Sheet 3: Peak Period Analysis ──────────────────────────
  const amPeak  = normalized.filter((r) => r.peak_period === "AM Peak");
  const pmPeak  = normalized.filter((r) => r.peak_period === "PM Peak");
  const offPeak = normalized.filter((r) => r.peak_period === "Off-Peak");
  const pct     = (n) => normalized.length ? +(n / normalized.length * 100).toFixed(1) : 0;

  const peakAoa = [
    ["Peak Period Analysis"],
    [],
    ["Period", "Row Count", "Total Vehicles", "Avg / Interval", "% of Total"],
    ["AM Peak",  amPeak.length,  sumCount(amPeak),  meanCount(amPeak),  pct(amPeak.length) ],
    ["PM Peak",  pmPeak.length,  sumCount(pmPeak),  meanCount(pmPeak),  pct(pmPeak.length) ],
    ["Off-Peak", offPeak.length, sumCount(offPeak), meanCount(offPeak), pct(offPeak.length)],
    ["TOTAL",    normalized.length, sumCount(normalized), meanCount(normalized), 100],
    [],
    ["AM Peak Detail (showing up to 500 rows)"],
    ["Timestamp", "Date", "Interval", "Day", "Movement", "Lane", "Count"],
    ...amPeak.slice(0, 500).map((r) => [
      toDisplayTime(r.interval_start), r.date_key, r.hour_interval, r.day_of_week,
      r.movement || "—", r.lane || "—", r.count_value,
    ]),
    [],
    ["PM Peak Detail (showing up to 500 rows)"],
    ["Timestamp", "Date", "Interval", "Day", "Movement", "Lane", "Count"],
    ...pmPeak.slice(0, 500).map((r) => [
      toDisplayTime(r.interval_start), r.date_key, r.hour_interval, r.day_of_week,
      r.movement || "—", r.lane || "—", r.count_value,
    ]),
  ];
  const wsPeak = XLSX.utils.aoa_to_sheet(peakAoa);
  wsPeak["!cols"] = [
    { wch: 20 }, { wch: 14 }, { wch: 18 }, { wch: 14 },
    { wch: 12  }, { wch: 10 }, { wch: 10 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPeak, "Peak Analysis");

  // ── Sheet 4: Daily Summary ─────────────────────────────────
  const byDay = {};
  for (const r of normalized) {
    if (!r.date_key) continue;
    if (!byDay[r.date_key]) {
      byDay[r.date_key] = { date: r.date_key, dow: r.day_of_week, total: 0, intervals: 0, am: 0, pm: 0, off: 0 };
    }
    const d = byDay[r.date_key];
    d.total     += r.count_value;
    d.intervals += 1;
    if      (r.peak_period === "AM Peak") d.am  += r.count_value;
    else if (r.peak_period === "PM Peak") d.pm  += r.count_value;
    else                                  d.off += r.count_value;
  }
  const dailyAoa = [
    ["Daily Traffic Summary"],
    [],
    ["Date", "Day of Week", "Total Vehicles", "Interval Count",
     "Avg / Interval", "AM Peak Total", "PM Peak Total", "Off-Peak Total"],
    ...Object.values(byDay)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => [
        d.date, d.dow, d.total, d.intervals,
        d.intervals > 0 ? Math.round(d.total / d.intervals) : 0,
        d.am, d.pm, d.off,
      ]),
  ];
  const wsDaily = XLSX.utils.aoa_to_sheet(dailyAoa);
  wsDaily["!cols"] = [
    { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 16 },
    { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDaily, "Daily Summary");

  // ── Sheet 5: Hourly Distribution ───────────────────────────
  const byHour = {};
  for (const r of normalized) {
    if (!r.hour_interval) continue;
    if (!byHour[r.hour_interval]) {
      byHour[r.hour_interval] = { hour: r.hour_interval, total: 0, count: 0 };
    }
    byHour[r.hour_interval].total += r.count_value;
    byHour[r.hour_interval].count += 1;
  }
  const hourlyAoa = [
    ["Hourly Traffic Distribution"],
    [],
    ["Hour", "Total Vehicles", "Interval Count", "Avg / Interval", "Period"],
    ...Object.values(byHour)
      .sort((a, b) => a.hour.localeCompare(b.hour))
      .map((h) => {
        const period =
          h.hour >= "06:00" && h.hour < "09:00" ? "AM Peak" :
          h.hour >= "15:00" && h.hour < "18:00" ? "PM Peak" : "Off-Peak";
        return [
          h.hour, h.total, h.count,
          h.count > 0 ? Math.round(h.total / h.count) : 0,
          period,
        ];
      }),
  ];
  const wsHourly = XLSX.utils.aoa_to_sheet(hourlyAoa);
  wsHourly["!cols"] = [
    { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsHourly, "Hourly Distribution");

  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(
    new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `${fileName}.xlsx`,
  );
}

// ═══════════════════════════════════════════════════════════
// REPORT ORCHESTRATOR  (PDF / DOCX)
// ═══════════════════════════════════════════════════════════

async function generateFullReport({ normalized, fileName, stats, report }) {
  const snapshots = await captureChartSnapshots(report?.rootSelector);
  if (report?.format === "docx") {
    return generateDocxReport({ normalized, fileName, stats, report, snapshots });
  }
  return generatePdfReport({ normalized, fileName, stats, report, snapshots });
}

// ═══════════════════════════════════════════════════════════
// PUBLIC API
// ═══════════════════════════════════════════════════════════

export async function exportMcData(rows, config = {}) {
  const {
    format          = "csv",
    includeMetadata = false,
    includeStats    = false,
    fileName        = "metrocount-export",
    appendTimestamp = true,
    stats           = {},
    report          = {},
    selectedCols    = ALL_COLS,
  } = config;

  const base       = fileName.replace(/\.[^/.]+$/, "");
  const suffix     = appendTimestamp ? `-${Date.now()}` : "";
  const name       = `${base}${suffix}`;
  const inputRows  = Array.isArray(rows) ? rows : [];
  const normalized = inputRows.map(deriveRowFields);

  switch (format) {
    case "pdf":
    case "docx":
      await generateFullReport({
        normalized,
        fileName: name,
        stats,
        report: { ...report, format, rowCount: inputRows.length },
      });
      break;

    case "excel":
    case "xlsx":
      generateExcelReport({
        normalized,
        fileName: name,
        stats,
        report: { ...report, rowCount: inputRows.length },
      });
      break;

    case "json": {
      const payload = includeStats
        ? { exported_at: new Date().toISOString(), stats, rows: normalized }
        : normalized;
      downloadBlob(
        new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" }),
        `${name}.json`,
      );
      break;
    }

    default: // "csv"
      generateCsvReport({
        inputRows,
        normalized,
        fileName: name,
        stats,
        report:      { ...report, rowCount: inputRows.length },
        selectedCols,
        includeMetadata,
        includeStats,
      });
  }
}