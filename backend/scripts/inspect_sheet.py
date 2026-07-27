"""Dump sheet names + first N rows of a deliverable file (xls/xlsx/csv/txt)."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ingest.readers import ReaderRegistry  # noqa: E402


def main() -> None:
    path = Path(sys.argv[1])
    nrows = int(sys.argv[2]) if len(sys.argv) > 2 else 20
    payload = path.read_bytes()
    wb = ReaderRegistry().read(path.name, payload)
    print(f"FILE: {path.name}  source_kind={wb.source_kind}  sheets={len(wb.sheets)}")
    for s in wb.sheets:
        print("\n" + "-" * 90)
        print(f"SHEET: {s.name!r}  headers({len(s.headers)})={s.headers}")
        if s.preamble_rows:
            print(f"  PREAMBLE ({len(s.preamble_rows)} rows):")
            for row in s.preamble_rows[:8]:
                print("    ", [str(c)[:22] for c in row][:14])
        print("  DATA ROWS:")
        for row in s.rows[:nrows]:
            items = list(row.items())[:14]
            print("    ", {k: str(v)[:18] for k, v in items})


if __name__ == "__main__":
    main()
