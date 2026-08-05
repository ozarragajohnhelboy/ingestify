"""Tests for sparse/padded Excel used-range handling."""

from __future__ import annotations

import io
import zipfile

from openpyxl import Workbook, load_workbook


def _xlsx_with_fake_tall_dimension(*, real_rows: int = 20, declared_end_row: int = 50_000) -> bytes:
    """Build a normal small xlsx, then rewrite sheet dimension + pad empty cells in XML."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Pad"
    ws.append(["Version:", 1])
    ws.append(["Count Type:", "PEDESTRIAN"])
    ws.append([])
    ws.append([None, None, "DIR", None, 1, 2, 3, 4])
    ws.append(["From", "To", "Class", "Sub-Class", 10, 20, 30, 40])
    for i in range(real_rows):
        ws.append([f"07:{i:02d}", None, "Bicycles", "Spandex", 1, 0, 2, 0])
    buf = io.BytesIO()
    wb.save(buf)
    original = buf.getvalue()

    # Inflate sheet XML size + dimension so inspect_sparse_xlsx_padding trips.
    with zipfile.ZipFile(io.BytesIO(original), "r") as src:
        parts = {info.filename: src.read(info.filename) for info in src.infolist()}

    sheet_name = next(name for name in parts if name.startswith("xl/worksheets/sheet") and name.endswith(".xml"))
    xml = parts[sheet_name]
    # Force a huge declared dimension.
    import re

    xml = re.sub(
        br'<dimension ref="[^"]+"',
        f'<dimension ref="A1:P{declared_end_row}"'.encode(),
        xml,
        count=1,
    )
    # Pad with empty style-only rows so uncompressed size crosses the threshold.
    pad = b"".join(
        f'<row r="{r}" spans="1:16"><c r="A{r}" s="1"/></row>'.encode()
        for r in range(declared_end_row - 200, declared_end_row + 1)
    )
    # Also add a large comment blob of spaces to push XML over 2MB quickly.
    pad += b"<!--" + (b" " * (2 * 1024 * 1024)) + b"-->"
    if b"</sheetData>" in xml:
        xml = xml.replace(b"</sheetData>", pad + b"</sheetData>", 1)
    else:
        xml = xml + pad
    parts[sheet_name] = xml

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as dst:
        for name, data in parts.items():
            dst.writestr(name, data)
    return out.getvalue()


def test_inspect_detects_sparse_padding() -> None:
    from app.ingest.readers.excel_sparse import inspect_sparse_xlsx_padding

    payload = _xlsx_with_fake_tall_dimension()
    info = inspect_sparse_xlsx_padding(payload)
    assert info is not None
    assert info.declared_rows >= 5_000
    assert info.sheet_xml_bytes >= 2 * 1024 * 1024


def test_slim_sparse_xlsx_keeps_content_only() -> None:
    from app.ingest.readers.excel_sparse import maybe_slim_sparse_xlsx

    payload = _xlsx_with_fake_tall_dimension(real_rows=12)
    slim, info = maybe_slim_sparse_xlsx(payload)
    assert info is not None
    assert len(slim) < len(payload)

    wb = load_workbook(io.BytesIO(slim), data_only=True, read_only=True)
    try:
        ws = wb.active
        assert ws.max_row is not None and ws.max_row < 5_000
        rows = list(ws.iter_rows(values_only=True))
        assert any(cell == "DIR" for row in rows for cell in row)
        assert any(cell == "Bicycles" for row in rows for cell in row)
    finally:
        wb.close()


def test_excel_reader_handles_sparse_padded_workbook() -> None:
    from app.ingest.readers import ExcelReader

    payload = _xlsx_with_fake_tall_dimension(real_rows=15)
    reader = ExcelReader()

    detect_wb = reader.read_for_detect("padded.xlsx", payload)
    assert detect_wb.sheets
    assert detect_wb.payload is None

    full_wb = reader.read("padded.xlsx", payload)
    assert full_wb.sheets
    assert full_wb.payload is not None
    # Slimmed payload should be smaller than the padded original.
    assert len(full_wb.payload) < len(payload)

    # Content survived.
    raw = full_wb.sheets[0].raw_rows or []
    flat = " ".join(" ".join(r) for r in raw).lower()
    assert "bicycles" in flat or "dir" in flat.lower()
