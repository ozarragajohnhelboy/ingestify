"""Tabular file readers — format I/O only, no deliverable business logic."""

from __future__ import annotations

import csv
import io
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from app.ingest.upload_safety import (
    _MAX_TABULAR_ROWS,
    cap_matrix_rows,
    cap_text_lines,
    safe_upload_error,
    validate_zip_archive,
)

# Detect only needs headers / early layout rows — avoid materializing huge sheets.
_DETECT_MAX_ROWS = 80
_DETECT_MAX_SHEETS = 12
# Keep original bytes off detect workbooks so adapters cannot re-parse the full file.
_DETECT_KEEP_PAYLOAD = False


@dataclass(slots=True)
class TableSheet:
    name: str
    headers: list[str]
    rows: list[dict[str, str]]
    raw_rows: list[list[str]] = field(default_factory=list)
    preamble_rows: list[list[Any]] = field(default_factory=list)
    # 0-based index of the header row in the source matrix (for Excel/CSV row audit).
    header_row_index: int = 0


@dataclass(slots=True)
class RawWorkbook:
    """Normalized multi-sheet tabular payload produced by any reader."""

    sheets: list[TableSheet]
    source_kind: str  # csv | excel | text | zip
    filename: str
    payload: bytes | None = None  # original bytes for specialized adapters
    encoding_note: str | None = None

    @property
    def primary(self) -> TableSheet | None:
        return self.sheets[0] if self.sheets else None

    def header_set(self) -> set[str]:
        headers: set[str] = set()
        for sheet in self.sheets:
            for h in sheet.headers:
                headers.add(str(h or "").strip().lower())
        return headers


class FileReader(Protocol):
    def can_read(self, filename: str, payload: bytes) -> bool: ...
    def read(self, filename: str, payload: bytes) -> RawWorkbook: ...


def _decode_text(payload: bytes) -> str:
    if payload.startswith(b"\xff\xfe"):
        return payload.decode("utf-16-le")
    if payload.startswith(b"\xfe\xff"):
        return payload.decode("utf-16-be")
    if payload.startswith(b"\xef\xbb\xbf"):
        return payload.decode("utf-8-sig")
    try:
        return payload.decode("utf-8")
    except UnicodeDecodeError:
        return payload.decode("latin-1")


_HEADER_HINTS = frozenset(
    {
        "date",
        "time",
        "interval",
        "timestamp",
        "obs_timestamp",
        "volume",
        "count",
        "value",
        "channel",
        "lane",
        "direction",
        "movement",
        "station_id",
        "site_id",
        "intid",
        "project_id",
        "class",
        "fhwa",
        "nbl",
        "nbt",
        "nbr",
        "sbl",
        "sbt",
        "sbr",
        "ebl",
        "ebt",
        "ebr",
        "wbl",
        "wbt",
        "wbr",
        "metric_name",
        "deliverable_type",
        "class_code",
        "movement_code",
        "nl",
        "nt",
        "nr",
        "nu",
        "sl",
        "st",
        "sr",
        "su",
        "el",
        "et",
        "er",
        "eu",
        "wl",
        "wt",
        "wr",
        "wu",
        "osp-1",
        "osp-2",
        "total",
        "inventory",
        "peds",
        "bikes",
        "am period",
        "pm period",
        "< 15",
        "15 - 19",
        "#1",
        "#2",
        "in",
        "out",
        "eastbound",
        "westbound",
        "volume",
    }
)


def _xls_cell_value(book: Any, cell: Any) -> Any:
    """Convert an xlrd cell into a Python value matching openpyxl semantics."""
    import xlrd

    ctype = cell.ctype
    value = cell.value
    if ctype == xlrd.XL_CELL_DATE:
        try:
            y, mo, d, h, mi, s = xlrd.xldate_as_tuple(value, book.datemode)
            from datetime import datetime as _dt, time as _t

            if (y, mo, d) == (0, 0, 0):
                return _t(h, mi, s)
            return _dt(y, mo, d, h, mi, s)
        except Exception:
            return value
    if ctype == xlrd.XL_CELL_NUMBER:
        # Preserve integers without a trailing .0 so headers like "1".."13" match.
        if float(value).is_integer():
            return int(value)
        return value
    if ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK):
        return None
    if ctype == xlrd.XL_CELL_BOOLEAN:
        return bool(value)
    return value


def _norm_cell(value: Any) -> str:
    return str(value or "").strip().lower()


def _hint_hit(cell: str) -> float:
    """Score one header cell. Short hints match whole words only.

    ``in`` must not match ``begins`` — that promoted interval rows to headers
    and turned duplicate ``0`` cells into ``0_1``, which then parsed as 1.
    """
    if cell in _HEADER_HINTS:
        return 2.0
    words = set(re.split(r"[\s_/\-]+", cell))
    if words & _HEADER_HINTS:
        return 2.0
    for hint in _HEADER_HINTS:
        if len(hint) < 4:
            continue
        if hint in cell:
            return 1.0
    return 0.0


def _header_row_score(row: list[Any]) -> float:
    cells = [_norm_cell(c) for c in row]
    nonempty = [c for c in cells if c]
    if len(nonempty) < 2:
        return 0.0
    hint_hits = sum(_hint_hit(cell) for cell in nonempty)
    # A row that starts with Time / Date / AM Period is a header even when a
    # later movement-code row has a similar raw score.
    if nonempty[0] in _HEADER_HINTS:
        hint_hits += 1.0
    # A single label plus counts (INVENTORY / 9 / 19 / 28) is a value row.
    # Keep a mostly numeric row only when at least two cells are real headers
    # (Class and Sub-Class next to 10 / 20 / 30).
    hint_cells = sum(1 for cell in nonempty if _hint_hit(cell) > 0)
    numericish = sum(1 for c in nonempty if c.replace(".", "", 1).isdigit())
    if hint_cells < 2 and numericish >= max(2, len(nonempty) // 2):
        return 0.0
    return hint_hits + (len(nonempty) * 0.15)


def _pick_header_index(matrix: list[list[Any]]) -> int:
    best_idx = 0
    best_score = -1.0
    scan = matrix[:50]
    for i, row in enumerate(scan):
        if not any(str(c or "").strip() for c in row):
            continue
        score = _header_row_score(row)
        if score > best_score:
            best_score = score
            best_idx = i
    if best_score > 0:
        return best_idx
    # Fallback: first non-empty row
    for i, row in enumerate(scan):
        if any(str(c or "").strip() for c in row):
            return i
    return 0


def _rows_from_matrix(
    matrix: list[list[Any]],
    *,
    sheet_name: str = "Sheet1",
    detect_only: bool = False,
) -> TableSheet:
    if not matrix:
        return TableSheet(name=sheet_name, headers=[], rows=[], raw_rows=[])
    header_idx = _pick_header_index(matrix)
    preamble_rows = [list(row) for row in matrix[:header_idx]]
    headers = [str(c or "").strip() for c in matrix[header_idx]]
    # Deduplicate empty header names
    seen: dict[str, int] = {}
    clean_headers: list[str] = []
    for h in headers:
        key = h or "col"
        n = seen.get(key, 0)
        seen[key] = n + 1
        clean_headers.append(key if n == 0 else f"{key}_{n}")
    rows: list[dict[str, str]] = []
    raw_rows: list[list[str]] = []
    for raw in matrix[header_idx + 1 :]:
        cells = [str(c if c is not None else "").strip() for c in raw]
        raw_rows.append(cells)
        if detect_only:
            # Detect matchers need headers + raw samples; skip dict materialization.
            continue
        if not any(cells):
            continue
        padded = cells + [""] * max(0, len(clean_headers) - len(cells))
        rows.append({clean_headers[i]: padded[i] for i in range(len(clean_headers))})
    return TableSheet(
        name=sheet_name,
        headers=clean_headers,
        rows=rows,
        raw_rows=raw_rows,
        preamble_rows=preamble_rows,
        header_row_index=header_idx,
    )


class CsvReader:
    def can_read(self, filename: str, payload: bytes) -> bool:
        return Path(filename).suffix.lower() in {".csv", ".tsv"}

    def read(self, filename: str, payload: bytes) -> RawWorkbook:
        text = _decode_text(payload)
        dialect = csv.excel
        try:
            sample = text[:4096]
            dialect = csv.Sniffer().sniff(sample, delimiters=",\t|;")
        except csv.Error:
            pass
        reader = csv.reader(io.StringIO(text), dialect)
        matrix = cap_matrix_rows([list(row) for row in reader])
        sheet = _rows_from_matrix(matrix, sheet_name=Path(filename).stem or "Sheet1")
        return RawWorkbook(sheets=[sheet], source_kind="csv", filename=filename, payload=payload)


class ExcelReader:
    def can_read(self, filename: str, payload: bytes) -> bool:
        return Path(filename).suffix.lower() in {".xlsx", ".xls", ".xlsm"}

    def read(self, filename: str, payload: bytes) -> RawWorkbook:
        suffix = Path(filename).suffix.lower()
        # Legacy BIFF .xls: extension or OLE2 magic. Never fall back xlsx→xlrd (hangs/crashes).
        is_legacy_xls = payload[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" or (
            suffix == ".xls" and payload[:2] != b"PK"
        )
        try:
            if is_legacy_xls:
                return self._read_legacy_xls(filename, payload)
            return self._read_openpyxl(filename, payload, detect_only=False)
        except Exception as exc:
            raise ValueError(safe_upload_error(exc)) from exc

    def read_for_detect(self, filename: str, payload: bytes) -> RawWorkbook:
        """Faster Excel load for study-type validation (read_only + row cap)."""
        suffix = Path(filename).suffix.lower()
        is_legacy_xls = payload[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" or (
            suffix == ".xls" and payload[:2] != b"PK"
        )
        try:
            if is_legacy_xls:
                return self._read_legacy_xls(filename, payload, max_rows=_DETECT_MAX_ROWS, detect_only=True)
            return self._read_openpyxl(filename, payload, detect_only=True)
        except Exception as exc:
            raise ValueError(safe_upload_error(exc)) from exc

    @staticmethod
    def _read_openpyxl(filename: str, payload: bytes, *, detect_only: bool = False) -> RawWorkbook:
        from openpyxl import load_workbook

        from app.ingest.readers.excel_sheets import load_workbook_all_sheets
        from app.ingest.readers.excel_sparse import (
            inspect_sparse_xlsx_padding,
            iter_sheet_content_rows,
            maybe_slim_sparse_xlsx,
        )

        max_rows = _DETECT_MAX_ROWS if detect_only else _MAX_TABULAR_ROWS
        validate_zip_archive(payload, label="Excel workbook")

        # NYCDOT Bikes/Peds custom templates often pad used-range to ~1M empty rows
        # (hundreds of MB of sheet XML). Detect: read_only + early-stop. Full: slim first.
        sparse_info = inspect_sparse_xlsx_padding(payload)
        work_payload = payload
        if sparse_info is not None and not detect_only:
            work_payload, sparse_info = maybe_slim_sparse_xlsx(payload)

        use_read_only = detect_only or sparse_info is not None or work_payload is not payload

        if use_read_only:
            # read_only skips styles/merged-cell bookkeeping — required for padded sheets.
            wb = load_workbook(io.BytesIO(work_payload), data_only=True, read_only=True)
        else:
            wb = load_workbook_all_sheets(work_payload, data_only=True)

        sheets: list[TableSheet] = []
        try:
            worksheets = list(wb.worksheets)
            if detect_only:
                worksheets = worksheets[:_DETECT_MAX_SHEETS]
            for ws in worksheets:
                if use_read_only or sparse_info is not None:
                    matrix = iter_sheet_content_rows(ws, max_rows=max_rows)
                else:
                    matrix = []
                    for row in ws.iter_rows(values_only=True):
                        matrix.append(list(row))
                        if len(matrix) >= max_rows:
                            break
                sheets.append(_rows_from_matrix(matrix, sheet_name=ws.title, detect_only=detect_only))
        finally:
            wb.close()

        # Prefer slimmed bytes when available so downstream re-loads stay cheap.
        # Detect still drops payload entirely (legacy adapters must not re-parse).
        kept_payload = None
        if not (detect_only and not _DETECT_KEEP_PAYLOAD):
            kept_payload = work_payload if sparse_info is not None else payload

        return RawWorkbook(
            sheets=sheets or [TableSheet(name="Sheet1", headers=[], rows=[])],
            source_kind="excel",
            filename=filename,
            payload=kept_payload,
        )

    @staticmethod
    def _read_legacy_xls(
        filename: str,
        payload: bytes,
        *,
        max_rows: int | None = None,
        detect_only: bool = False,
    ) -> RawWorkbook:
        import xlrd

        row_cap = max_rows if max_rows is not None else _MAX_TABULAR_ROWS
        book = xlrd.open_workbook(file_contents=payload)
        sheets: list[TableSheet] = []
        sheet_iter = list(book.sheets())
        if detect_only:
            sheet_iter = sheet_iter[:_DETECT_MAX_SHEETS]
        for ws in sheet_iter:
            matrix: list[list[Any]] = []
            for r in range(min(ws.nrows, row_cap)):
                row_vals: list[Any] = []
                for c in range(ws.ncols):
                    cell = ws.cell(r, c)
                    row_vals.append(_xls_cell_value(book, cell))
                matrix.append(row_vals)
            sheets.append(_rows_from_matrix(matrix, sheet_name=ws.name, detect_only=detect_only))
        return RawWorkbook(
            sheets=sheets or [TableSheet(name="Sheet1", headers=[], rows=[])],
            source_kind="excel",
            filename=filename,
            payload=None if detect_only and not _DETECT_KEEP_PAYLOAD else payload,
        )


class TextReader:
    """Line-oriented / fixed-width style files (PRN, Traffix, MetroCount)."""

    def can_read(self, filename: str, payload: bytes) -> bool:
        return Path(filename).suffix.lower() in {".txt", ".prn", ".dat"}

    def read(self, filename: str, payload: bytes) -> RawWorkbook:
        text = _decode_text(payload)
        lines = cap_text_lines(text.splitlines())
        # Try whitespace-delimited table first
        matrix = cap_matrix_rows([line.split() for line in lines if line.strip()])
        sheet = _rows_from_matrix(matrix, sheet_name=Path(filename).stem or "Sheet1")
        # Keep original lines for specialized extractors via extras on sheet name convention
        sheet.raw_rows = [[line] for line in lines]
        return RawWorkbook(
            sheets=[sheet],
            source_kind="text",
            filename=filename,
            payload=payload,
            encoding_note="utf-8-or-latin1",
        )


class ZipReader:
    def can_read(self, filename: str, payload: bytes) -> bool:
        return Path(filename).suffix.lower() == ".zip" or payload[:2] == b"PK"

    def read(self, filename: str, payload: bytes) -> RawWorkbook:
        validate_zip_archive(payload, label="ZIP upload")
        registry = ReaderRegistry()
        sheets: list[TableSheet] = []
        try:
            with zipfile.ZipFile(io.BytesIO(payload)) as zf:
                for info in zf.infolist():
                    if info.is_dir() or info.filename.startswith("__"):
                        continue
                    inner = zf.read(info.filename)
                    reader = registry.resolve(info.filename, inner)
                    if reader is None:
                        continue
                    book = reader.read(info.filename, inner)
                    for sheet in book.sheets:
                        sheet.name = f"{info.filename}::{sheet.name}"
                        sheets.append(sheet)
        except Exception as exc:
            raise ValueError(safe_upload_error(exc)) from exc
        return RawWorkbook(sheets=sheets, source_kind="zip", filename=filename, payload=payload)


class ReaderRegistry:
    def __init__(self) -> None:
        self._readers: list[FileReader] = [CsvReader(), ExcelReader(), TextReader(), ZipReader()]

    def resolve(self, filename: str, payload: bytes) -> FileReader | None:
        for reader in self._readers:
            if reader.can_read(filename, payload):
                return reader
        return None

    def read(self, filename: str, payload: bytes, *, detect_only: bool = False) -> RawWorkbook:
        reader = self.resolve(filename, payload)
        if reader is None:
            raise ValueError(f"No file reader for {filename}")
        try:
            if detect_only and isinstance(reader, ExcelReader):
                return reader.read_for_detect(filename, payload)
            return reader.read(filename, payload)
        except Exception as exc:
            raise ValueError(safe_upload_error(exc)) from exc
