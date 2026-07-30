from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage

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


def _workbook_with_sheet_images() -> bytes:
    wb = Workbook()
    first = wb.active
    first.title = "Day 1"
    first_img = XLImage(io.BytesIO(_tiny_png()))
    first.add_image(first_img, "A1")

    second = wb.create_sheet("Data")
    second_img = XLImage(io.BytesIO(_tiny_png()))
    second.add_image(second_img, "B2")

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_is_workbook_image_candidate_for_excel_extensions() -> None:
    assert is_workbook_image_candidate("report.xlsx", b"PK\x03\x04") is True
    assert is_workbook_image_candidate("report.xls", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") is True
    assert is_workbook_image_candidate("report.csv", b"a,b,c") is False


def test_extract_workbook_embedded_images_per_worksheet() -> None:
    payload = _workbook_with_sheet_images()
    images = extract_workbook_embedded_images("report.xlsx", payload)
    assert len(images) == 2
    sheets = {image.sheet_name for image in images}
    assert sheets == {"Day 1", "Data"}
    assert all(image.extension == ".png" for image in images)
    assert all(image.payload for image in images)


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
