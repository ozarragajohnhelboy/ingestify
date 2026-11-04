import * as XLSX from "xlsx";
import { parseDeliverableIdsFromFileName } from "./uploadClassification.js";

function excelCellDateTime(value, date1904) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value, { date1904 });
    if (!parsed?.y || !parsed?.m || !parsed?.d) return null;
    const date = `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    const time = `${String(parsed.H || 0).padStart(2, "0")}:${String(parsed.M || 0).padStart(2, "0")}`;
    return { date, dateTime: `${date}T${time}` };
  }

  const text = String(value ?? "").trim();
  const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2}))?/);
  if (isoMatch) {
    const [, year, month, day, hour = "0", minute = "0"] = isoMatch;
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { date, dateTime: `${date}T${String(hour).padStart(2, "0")}:${minute}` };
  }

  const usMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?/i);
  if (usMatch) {
    const [, month, day, rawYear, rawHour = "0", minute = "0", meridiem] = usMatch;
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    let hour = Number(rawHour);
    if (meridiem?.toUpperCase() === "AM" && hour === 12) hour = 0;
    if (meridiem?.toUpperCase() === "PM" && hour < 12) hour += 12;
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { date, dateTime: `${date}T${String(hour).padStart(2, "0")}:${minute}` };
  }

  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const date = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
    const time = `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
    return { date, dateTime: `${date}T${time}` };
  }

  return null;
}

function countValue(value, blankValue) {
  if (value == null || String(value).trim() === "") return blankValue;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return String(value).trim();
}

function countColumns(rows, sheet, timeHeaderRow, headerLabel) {
  for (let groupRow = Math.max(0, timeHeaderRow - 5); groupRow < timeHeaderRow; groupRow += 1) {
    for (let groupColumn = 0; groupColumn < rows[groupRow].length; groupColumn += 1) {
      if (String(rows[groupRow][groupColumn] ?? "").trim().toUpperCase() !== headerLabel) continue;

      const merge = (sheet["!merges"] || []).find(
        (range) => range.s.r === groupRow && groupColumn >= range.s.c && groupColumn <= range.e.c,
      );
      let startColumn = merge?.s.c ?? groupColumn;
      let endColumn = merge?.e.c;
      if (endColumn == null) {
        endColumn = rows[groupRow].length - 1;
        for (let column = startColumn + 1; column < rows[groupRow].length; column += 1) {
          if (rows[groupRow][column] != null && String(rows[groupRow][column]).trim()) {
            endColumn = column - 1;
            break;
          }
        }
      }

      const columns = [];
      for (let column = startColumn; column <= endColumn; column += 1) {
        let movement = "";
        for (let headerRow = groupRow + 1; headerRow <= timeHeaderRow; headerRow += 1) {
          const label = String(rows[headerRow]?.[column] ?? "").trim().toUpperCase();
          if (label && label !== "TIME") movement = label;
        }
        if (movement) columns.push({ movement, column });
      }
      if (columns.length) return columns;
    }
  }
  return null;
}

function rememberMovement(movements, movement) {
  if (movement && !movements.includes(movement)) movements.push(movement);
}

/** The "Project ID & Loc" cell at the top of the report, like 26-770145-001. */
function sheetProjectId(rows) {
  for (const row of rows.slice(0, 15)) {
    const labelAt = row.findIndex((value) => /project\s*id/i.test(String(value ?? "")));
    if (labelAt < 0) continue;
    for (const value of row.slice(labelAt + 1)) {
      const projectId = parseDeliverableIdsFromFileName(String(value ?? "")).projectId;
      if (projectId) return projectId;
    }
  }
  return "";
}

function textCell(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** The "Notes" cell text: the rest of its row, and the text just under it. Numbers are skipped. */
function sheetNotes(rows) {
  const parts = [];
  rows.forEach((row, rowIndex) => {
    const at = row.findIndex((value) => /^\s*notes?\b/i.test(textCell(value)));
    if (at < 0) return;
    parts.push(row.slice(at).map(textCell).join(" "));
    for (const below of rows.slice(rowIndex + 1, rowIndex + 4)) {
      parts.push([below[at], below[at + 1]].map(textCell).join(" "));
    }
  });
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export const ALG_REPORT_EXTENSIONS = new Set(["xlsx", "csv"]);

function fileExtension(file) {
  return String(file?.name || "").match(/\.([^.]+)$/)?.[1]?.toLowerCase() || "";
}

/** Empty, wrong type, or not an .xlsx/.csv. */
export function algReportFileKindError(file) {
  if (!ALG_REPORT_EXTENSIONS.has(fileExtension(file))) {
    return "Choose an .xlsx or .csv file.";
  }
  if (file && typeof file.size === "number" && file.size <= 0) {
    return "This file is empty.";
  }
  return "";
}

async function readAlgWorkbook(file) {
  const extension = fileExtension(file);
  if (extension === "csv") {
    const text = new TextDecoder("utf-8").decode(await file.arrayBuffer());
    if (!String(text).trim()) throw new Error("This file is empty.");
    return XLSX.read(text, { type: "string", cellDates: false });
  }
  const buffer = await file.arrayBuffer();
  if (!buffer.byteLength) throw new Error("This file is empty.");
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4B) {
    throw new Error("This file is corrupted or could not be read.");
  }
  return XLSX.read(buffer, { type: "array", cellDates: false });
}

export async function readAlgReportFile(file) {
  const kindError = algReportFileKindError(file);
  if (kindError) throw new Error(kindError);

  let workbook;
  try {
    workbook = await readAlgWorkbook(file);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message === "This file is empty.") throw err;
    throw new Error("This file is corrupted or could not be read.");
  }
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const dates = new Set();
  const algorithmCounts = {};
  const manualCounts = {};
  const movements = [];
  let foundTimeColumn = false;
  let foundAlgorithmCountColumns = false;
  let foundManualCountColumns = false;
  let projectId = "";
  let notes = "";

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
    });
    projectId = projectId || sheetProjectId(rows);
    notes = [notes, sheetNotes(rows)].filter(Boolean).join(" ");

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const timeColumn = rows[rowIndex].findIndex(
        (value) => String(value ?? "").trim().toUpperCase() === "TIME",
      );
      if (timeColumn < 0) continue;

      foundTimeColumn = true;
      const algorithmColumns = countColumns(rows, sheet, rowIndex, "ALGORITHM COUNTS");
      const manualColumns = countColumns(rows, sheet, rowIndex, "MANUAL COUNTS");
      if (!algorithmColumns || !manualColumns) continue;
      foundAlgorithmCountColumns = true;
      foundManualCountColumns = true;
      for (const { movement } of [...algorithmColumns, ...manualColumns]) rememberMovement(movements, movement);
      for (let dataIndex = rowIndex + 1; dataIndex < rows.length; dataIndex += 1) {
        const time = excelCellDateTime(rows[dataIndex][timeColumn], date1904);
        if (!time) continue;
        dates.add(time.date);
        const algorithmForTime = algorithmCounts[time.dateTime] || {};
        for (const { movement, column } of algorithmColumns) {
          algorithmForTime[movement] = countValue(rows[dataIndex][column], 0);
        }
        algorithmCounts[time.dateTime] = algorithmForTime;
        const manualForTime = manualCounts[time.dateTime] || {};
        for (const { movement, column } of manualColumns) {
          manualForTime[movement] = countValue(rows[dataIndex][column], "");
        }
        manualCounts[time.dateTime] = manualForTime;
      }
    }
  }

  if (!foundTimeColumn || !foundAlgorithmCountColumns || !foundManualCountColumns || !dates.size) {
    throw new Error("This file does not match the ALG report template.");
  }

  return { dates: [...dates].sort(), movements, algorithmCounts, manualCounts, sheetProjectId: projectId, notes };
}
