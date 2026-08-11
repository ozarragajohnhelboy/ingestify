from __future__ import annotations

import csv
import io

from app.services.pg_copy_buffer import build_pg_copy_csv_buffer


def test_build_pg_copy_csv_buffer_encodes_unicode_as_utf8() -> None:
    buffer = build_pg_copy_csv_buffer([["José Niño", "Cañada"]])
    assert isinstance(buffer, io.BytesIO)
    text = buffer.getvalue().decode("utf-8")
    row = next(csv.reader(io.StringIO(text)))
    assert row == ["José Niño", "Cañada"]
