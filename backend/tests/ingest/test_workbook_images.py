from __future__ import annotations

import io
import zipfile

from app.ingest.workbook_images import (
    embedded_image_hash,
    extract_workbook_embedded_images,
    is_workbook_image_candidate,
)


def _tiny_png() -> bytes:
    return bytes(
        [
            0x89,
            0x50,
            0x4E,
            0x47,
            0x0D,
            0x0A,
            0x1A,
            0x0A,
            0,
            0,
            0,
            0x0D,
            0x49,
            0x48,
            0x44,
            0x52,
            0,
            0,
            0,
            1,
            0,
            0,
            0,
            1,
            8,
            2,
            0,
            0,
            0,
            0x90,
            0x77,
            0x53,
            0xDE,
            0,
            0,
            0,
            0x0C,
            0x49,
            0x44,
            0x41,
            0x54,
            8,
            0xD7,
            0x63,
            0xF8,
            0xCF,
            0xC0,
            0,
            0,
            0,
            2,
            0,
            1,
            0xE2,
            0x21,
            0xBC,
            0x33,
            0,
            0,
            0,
            0,
            0x49,
            0x45,
            0x4E,
            0x44,
            0xAE,
            0x42,
            0x60,
            0x82,
        ]
    )


def _workbook_with_sheet_images(sheet_names: tuple[str, ...] = ("Day 1", "Data")) -> bytes:
    """Build a minimal OOXML workbook with embedded images (no Pillow/openpyxl Image)."""
    png = _tiny_png()
    sheet_tags = "\n".join(
        f'    <sheet name="{name}" sheetId="{index}" r:id="rId{index}"/>'
        for index, name in enumerate(sheet_names, start=1)
    )
    workbook_xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
{sheet_tags}
  </sheets>
</workbook>"""
    workbook_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
""" + "\n".join(
        f'  <Relationship Id="rId{index}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{index}.xml"/>'
        for index in range(1, len(sheet_names) + 1)
    ) + "\n</Relationships>"
    worksheet_overrides = "\n".join(
        f'  <Override PartName="/xl/worksheets/sheet{index}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        for index in range(1, len(sheet_names) + 1)
    )
    drawing_overrides = "\n".join(
        f'  <Override PartName="/xl/drawings/drawing{index}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'
        for index in range(1, len(sheet_names) + 1)
    )
    content_types = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
{worksheet_overrides}
{drawing_overrides}
</Types>"""
    root_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""
    worksheet_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>"""
    drawing_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"/>"""

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", root_rels)
        archive.writestr("xl/workbook.xml", workbook_xml)
        archive.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        for index, _name in enumerate(sheet_names, start=1):
            archive.writestr(f"xl/worksheets/sheet{index}.xml", worksheet_xml)
            archive.writestr(
                f"xl/worksheets/_rels/sheet{index}.xml.rels",
                f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing{index}.xml"/>
</Relationships>""",
            )
            archive.writestr(f"xl/drawings/drawing{index}.xml", drawing_xml)
            archive.writestr(
                f"xl/drawings/_rels/drawing{index}.xml.rels",
                f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image{index}.png"/>
</Relationships>""",
            )
            archive.writestr(f"xl/media/image{index}.png", png)
    return buf.getvalue()


def test_is_workbook_image_candidate_for_excel_extensions() -> None:
    assert is_workbook_image_candidate("report.xlsx", b"PK\x03\x04") is True
    assert is_workbook_image_candidate("report.xls", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") is True
    assert is_workbook_image_candidate("report.csv", b"a,b,c") is False


def _workbook_with_vml_sheet_images() -> bytes:
    """Build OOXML workbook with legacy VML drawing relationships."""
    png = _tiny_png()
    sheet_names = ("Summary",)
    workbook_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Summary" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>"""
    workbook_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>"""
    content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>"""
    root_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""
    worksheet_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>"""
    vml_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xml xmlns:v="urn:schemas-microsoft-com:vml"/>"""

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", root_rels)
        archive.writestr("xl/workbook.xml", workbook_xml)
        archive.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        archive.writestr("xl/worksheets/sheet1.xml", worksheet_xml)
        archive.writestr(
            "xl/worksheets/_rels/sheet1.xml.rels",
            """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/>
</Relationships>""",
        )
        archive.writestr("xl/drawings/vmlDrawing1.vml", vml_xml)
        archive.writestr(
            "xl/drawings/_rels/vmlDrawing1.vml.rels",
            """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
</Relationships>""",
        )
        archive.writestr("xl/media/image1.png", png)
    return buf.getvalue()


def test_extract_workbook_embedded_images_vml_drawings() -> None:
    payload = _workbook_with_vml_sheet_images()
    images = extract_workbook_embedded_images("report.xlsx", payload)
    assert len(images) == 1
    assert images[0].sheet_name == "Summary"
    assert images[0].extension == ".png"


def test_extract_workbook_embedded_images_per_worksheet() -> None:
    payload = _workbook_with_sheet_images()
    images = extract_workbook_embedded_images("report.xlsx", payload)
    assert len(images) == 2
    sheets = {image.sheet_name for image in images}
    assert sheets == {"Day 1", "Data"}
    assert all(image.extension == ".png" for image in images)
    assert all(image.payload for image in images)


def test_extract_workbook_embedded_images_skips_asset_blacklisted_sheets() -> None:
    payload = _workbook_with_sheet_images(("Peak Summary", "Data"))
    images = extract_workbook_embedded_images("report.xlsx", payload)
    assert len(images) == 1
    assert images[0].sheet_name == "Data"


def test_asset_image_skip_helpers_are_case_insensitive() -> None:
    from app.ingest.workbook_images import (
        ASSET_IMAGE_SKIP_WORKSHEETS,
        EmbeddedWorkbookImage,
        _asset_eligible_workbook_images,
        _is_asset_image_skip_worksheet,
        _worksheet_name_key,
    )

    assert "peak summary" in ASSET_IMAGE_SKIP_WORKSHEETS
    assert _is_asset_image_skip_worksheet("peak summary", skip_terms=ASSET_IMAGE_SKIP_WORKSHEETS) is True
    assert _is_asset_image_skip_worksheet("Data - Peak Summary", skip_terms=ASSET_IMAGE_SKIP_WORKSHEETS) is True
    assert _is_asset_image_skip_worksheet("Data", skip_terms=ASSET_IMAGE_SKIP_WORKSHEETS) is False
    kept = _asset_eligible_workbook_images(
        [
            EmbeddedWorkbookImage("Peak Summary", 1, "a.png", b"1", "image/png", ".png"),
            EmbeddedWorkbookImage("Data", 1, "b.png", b"2", "image/png", ".png"),
        ],
        skip_terms=ASSET_IMAGE_SKIP_WORKSHEETS,
    )
    assert [image.sheet_name for image in kept] == ["Data"]


def test_embedded_image_hash_is_unique_per_sheet() -> None:
    payload = _workbook_with_sheet_images()
    images = extract_workbook_embedded_images("report.xlsx", payload)
    hashes = [embedded_image_hash(image) for image in images]
    assert len(hashes) == len(set(hashes))


def test_extract_workbook_embedded_images_real_drone_fixture() -> None:
    from pathlib import Path

    path = Path(r"C:\Users\nds-25217\Documents\MS3\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx")
    if not path.is_file():
        return
    images = extract_workbook_embedded_images(path.name, path.read_bytes())
    assert len(images) == 1
    assert images[0].sheet_name == "26-470021"
    assert images[0].extension == ".jpg"
    assert images[0].payload
    assert len(images[0].payload) > 1000
