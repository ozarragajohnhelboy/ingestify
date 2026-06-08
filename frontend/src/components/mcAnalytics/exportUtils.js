import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ImageRun,
} from "docx";
import { fmtTs } from "./utils.js";

function deriveRowFields(row) {
  const baseIso = row.interval_start ? new Date(row.interval_start).toISOString() : "";
  const dateKey = baseIso ? baseIso.split("T")[0] : "";
  const hourInterval = baseIso ? baseIso.split("T")[1].substring(0, 5) : "";
  const dayOfWeek = baseIso
    ? new Date(baseIso).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })
    : "";
  const peakPeriod =
    hourInterval >= "06:00" && hourInterval < "09:00"
      ? "AM Peak"
      : hourInterval >= "15:00" && hourInterval < "18:00"
        ? "PM Peak"
        : "Off-Peak";
  return {
    interval_start: baseIso,
    count_value: row.count_value ?? 0,
    movement: row.movement || "",
    lane: row.lane ?? "",
    date_key: dateKey,
    hour_interval: hourInterval,
    day_of_week: dayOfWeek,
    peak_period: peakPeriod,
    class_type: Array.isArray(row.types) ? row.types.join(",") : "",
  };
}

const COLUMN_MAP = {
  interval_start: { header: "Timestamp", value: (r) => r.interval_start },
  count_value: { header: "Volume Count", value: (r) => r.count_value },
  movement: { header: "Movement", value: (r) => r.movement },
  lane: { header: "Lane", value: (r) => r.lane },
  date_key: { header: "Date_Key", value: (r) => r.date_key },
  hour_interval: { header: "Hour_Interval", value: (r) => r.hour_interval },
  day_of_week: { header: "Day_Of_Week", value: (r) => r.day_of_week },
  peak_period: { header: "Peak_Period", value: (r) => r.peak_period },
  class_type: { header: "Class_Type", value: (r) => r.class_type },
};

function escapeCsv(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

async function captureChartSnapshots(rootSelector = "#mc-analytics-report") {
  const root = document.querySelector(rootSelector);
  if (!root) return [];
  const nodes = [...root.querySelectorAll("[data-mc-chart-export]")];
  const snapshots = [];
  for (const node of nodes) {
    const label = node.getAttribute("data-mc-chart-export") || "Chart";
    try {
      const canvas = await html2canvas(node, {
        backgroundColor: null,
        scale: 2,
        logging: false,
        useCORS: true,
      });
      snapshots.push({
        label,
        dataUrl: canvas.toDataURL("image/png"),
        width: canvas.width,
        height: canvas.height,
      });
    } catch {
      // Skip charts that cannot be rasterized.
    }
  }
  return snapshots;
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(",")[1] || "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function buildSummaryLines(stats = {}, report = {}) {
  const lines = [
    `Source file: ${report.fileName || "—"}`,
    `Kind: ${String(report.kind || "volume").toUpperCase()}`,
    `Total vehicles: ${(stats.total || 0).toLocaleString()}`,
    `Average per interval: ${(stats.avg || 0).toLocaleString()}`,
    `Peak hour: ${stats.peakLabel || "—"}${stats.peakCount ? ` (${stats.peakCount.toLocaleString()} vehicles)` : ""}`,
    `Date range: ${stats.dateRange || "—"}`,
    `Filtered rows: ${(report.rowCount ?? 0).toLocaleString()}`,
  ];
  if (report.dataQuality) {
    lines.push(`Data quality score: ${report.dataQuality.qualityScore ?? 100}%`);
    lines.push(`Quality issues: ${report.dataQuality.totalIssues ?? 0}`);
  }
  return lines;
}

async function generatePdfReport({ normalized, fileName, stats, report, snapshots }) {
  const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "letter" });
  const margin = 40;
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  let y = margin;

  const addPageIfNeeded = (needed = 24) => {
    if (y + needed > pageH - margin) {
      pdf.addPage();
      y = margin;
    }
  };

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  pdf.setTextColor(37, 99, 235);
  pdf.text("MetroCount Traffic Analytics Report", margin, y);
  y += 22;

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(10);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`Generated ${new Date().toLocaleString()} · ${fileName}`, margin, y);
  y += 18;

  pdf.setTextColor(30, 41, 59);
  for (const line of buildSummaryLines(stats, report)) {
    addPageIfNeeded(14);
    pdf.text(line, margin, y);
    y += 14;
  }
  y += 8;

  for (const snap of snapshots) {
    addPageIfNeeded(40);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.text(snap.label, margin, y);
    y += 12;
    const maxW = pageW - margin * 2;
    const ratio = snap.height / snap.width;
    const imgW = maxW;
    const imgH = imgW * ratio;
    addPageIfNeeded(imgH + 12);
    pdf.addImage(snap.dataUrl, "PNG", margin, y, imgW, imgH);
    y += imgH + 16;
  }

  addPageIfNeeded(30);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(12);
  pdf.text("Data Sample (first 40 rows)", margin, y);
  y += 16;

  pdf.setFontSize(9);
  const headers = ["Interval Start", "Count", "Movement", "Lane"];
  const colW = [(pageW - margin * 2) * 0.42, (pageW - margin * 2) * 0.18, (pageW - margin * 2) * 0.22, (pageW - margin * 2) * 0.18];
  addPageIfNeeded(14);
  pdf.setFont("helvetica", "bold");
  let x = margin;
  headers.forEach((header, i) => {
    pdf.text(header, x, y);
    x += colW[i];
  });
  y += 12;
  pdf.setFont("helvetica", "normal");

  for (const row of normalized.slice(0, 40)) {
    addPageIfNeeded(12);
    x = margin;
    const cells = [
      fmtTs(row.interval_start),
      String(row.count_value ?? 0),
      row.movement || "—",
      row.lane ? String(row.lane) : "—",
    ];
    cells.forEach((cell, i) => {
      pdf.text(String(cell).slice(0, 42), x, y);
      x += colW[i];
    });
    y += 12;
  }

  pdf.save(`${fileName}.pdf`);
}

async function generateDocxReport({ normalized, fileName, stats, report, snapshots }) {
  const children = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: "MetroCount Traffic Analytics Report", bold: true })],
    }),
    new Paragraph({
      children: [new TextRun({ text: `Generated ${new Date().toLocaleString()} · ${fileName}`, italics: true })],
    }),
    ...buildSummaryLines(stats, report).map(
      (line) => new Paragraph({ children: [new TextRun(line)] })
    ),
  ];

  for (const snap of snapshots) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun({ text: snap.label, bold: true })],
      })
    );
    const bytes = dataUrlToUint8Array(snap.dataUrl);
    const targetW = 520;
    const targetH = Math.round((snap.height / snap.width) * targetW);
    children.push(
      new Paragraph({
        children: [
          new ImageRun({
            data: bytes,
            transformation: { width: targetW, height: targetH },
            type: "png",
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: "Data Sample (first 40 rows)", bold: true })],
    })
  );

  const tableRows = [
    new TableRow({
      children: ["Interval Start", "Count", "Movement", "Lane"].map(
        (text) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold: true })] })] })
      ),
    }),
    ...normalized.slice(0, 40).map(
      (row) => new TableRow({
        children: [
          fmtTs(row.interval_start),
          String(row.count_value ?? 0),
          row.movement || "—",
          row.lane ? String(row.lane) : "—",
        ].map(
          (text) => new TableCell({ children: [new Paragraph(String(text))] })
        ),
      })
    ),
  ];

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: tableRows,
    })
  );

  const doc = new Document({ sections: [{ children }] });
  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `${fileName}.docx`);
}

async function generateFullAnalyticsReport({ normalized, fileName, stats, report }) {
  const snapshots = await captureChartSnapshots(report?.rootSelector);
  if (report?.format === "docx") {
    await generateDocxReport({ normalized, fileName, stats, report, snapshots });
    return;
  }
  await generatePdfReport({ normalized, fileName, stats, report, snapshots });
}

export async function exportMcData(rows, config = {}) {
  const {
    format = "csv",
    includeMetadata = false,
    includeStats = false,
    fileName = "metrocount-export",
    appendTimestamp = true,
    stats = {},
    report = {},
    selectedCols = ["interval_start", "count_value", "movement", "lane"],
  } = config;

  const baseName = fileName.replace(/\.[^/.]+$/, "");
  const suffix = appendTimestamp ? `-${Date.now()}` : "";
  const normalized = rows.map(deriveRowFields);
  const cols = selectedCols.filter((key) => COLUMN_MAP[key]);

  if (format === "pdf" || format === "docx") {
    await generateFullAnalyticsReport({
      normalized,
      fileName: `${baseName}${suffix}`,
      stats,
      report: { ...report, format, rowCount: rows.length },
    });
    return;
  }

  if (format === "json") {
    const payload = includeStats
      ? { exported_at: new Date().toISOString(), stats, rows: normalized }
      : normalized;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" });
    downloadBlob(blob, `${baseName}${suffix}.json`);
    return;
  }

  const headers = cols.map((key) => COLUMN_MAP[key].header).join(",");
  const lines = normalized.map((row) =>
    cols.map((key) => escapeCsv(COLUMN_MAP[key].value(row))).join(",")
  );
  let fileContent = [headers, ...lines].join("\n");

  if (includeMetadata) {
    const metaHeader = `# METROCOUNT EXPORT\n# Generated: ${new Date().toISOString()}\n# Rows: ${rows.length}\n# Total Count: ${stats.total ?? "N/A"}\n# ------------------------------------------------\n`;
    fileContent = metaHeader + fileContent;
  }

  if (includeStats) {
    fileContent += `\n\n# Summary Stats\n# Total Vehicles: ${stats.total ?? 0}\n# Avg/Hour: ${stats.avg ?? 0}\n# Peak Hour: ${stats.peakLabel ?? "—"}\n`;
  }

  const blob = new Blob([fileContent], { type: "text/csv;charset=utf-8;" });
  downloadBlob(blob, `${baseName}${suffix}.csv`);
}
