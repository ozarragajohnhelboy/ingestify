"""Build UTF-8 CSV buffers for psycopg2 COPY (avoids ASCII encode errors on Windows)."""
from __future__ import annotations

import csv
import io
from typing import Any, Iterable


def build_pg_copy_csv_buffer(rows: Iterable[Iterable[Any]]) -> io.BytesIO:
    """Return a seekable UTF-8 byte buffer suitable for ``cursor.copy_expert``."""
    text_buffer = io.StringIO()
    writer = csv.writer(text_buffer)
    for row in rows:
        writer.writerow(row)
    byte_buffer = io.BytesIO(text_buffer.getvalue().encode("utf-8"))
    byte_buffer.seek(0)
    return byte_buffer
