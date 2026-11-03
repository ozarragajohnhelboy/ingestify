import * as XLSX from "xlsx";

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

function manualCountValue(value) {
  if (value == null || String(value).trim() === "") return "";
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return String(value).trim();
}

function manualCountColumns(rows, sheet, timeHeaderRow) {
  for (let groupRow = Math.max(0, timeHeaderRow - 5); groupRow < timeHeaderRow; groupRow += 1) {
    for (let groupColumn = 0; groupColumn < rows[groupRow].length; groupColumn += 1) {
      if (String(rows[groupRow][groupColumn] ?? "").trim().toUpperCase() !== "MANUAL COUNTS") continue;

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
          if (label) movement = label;
        }
        if (movement) columns.push({ movement, column });
      }
      if (columns.length) return columns;
    }
  }
  return null;
}

export async function readAlgReportFile(file) {
  const extension = String(file?.name || "").match(/\.([^.]+)$/)?.[1]?.toLowerCase();
  if (!new Set(["xls", "xlsx", "xlsm"]).has(extension)) {
    throw new Error("Choose an Excel file (.xls, .xlsx, or .xlsm).");
  }

  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const dates = new Set();
  const manualCounts = {};
  const movements = new Set();
  let foundTimeColumn = false;
  let foundManualCountColumns = false;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
    });

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const timeColumn = rows[rowIndex].findIndex(
        (value) => String(value ?? "").trim().toUpperCase() === "TIME",
      );
      if (timeColumn < 0) continue;

      foundTimeColumn = true;
      const manualColumns = manualCountColumns(rows, sheet, rowIndex);
      if (!manualColumns) continue;
      foundManualCountColumns = true;
      for (const { movement } of manualColumns) movements.add(movement);
      for (let dataIndex = rowIndex + 1; dataIndex < rows.length; dataIndex += 1) {
        const time = excelCellDateTime(rows[dataIndex][timeColumn], date1904);
        if (!time) continue;
        dates.add(time.date);
        const countsForTime = manualCounts[time.dateTime] || {};
        for (const { movement, column } of manualColumns) {
          countsForTime[movement] = manualCountValue(rows[dataIndex][column]);
        }
        manualCounts[time.dateTime] = countsForTime;
      }
    }
  }

  if (!foundTimeColumn) {
    throw new Error('Could not find a "TIME" column in the Excel file.');
  }
  if (!foundManualCountColumns) {
    throw new Error('Could not find movement columns under "Manual Counts".');
  }
  if (!dates.size) {
    throw new Error('No valid dates were found in the Excel file\'s "TIME" column.');
  }

  return { dates: [...dates].sort(), movements: [...movements], manualCounts };
}
