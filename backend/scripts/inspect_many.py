"""Terse layout dump for many files: sheet names + headers + N data rows each."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ingest.readers import ReaderRegistry  # noqa: E402

ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")

FILES = [
    r"Contracts\NYC\NYCDOT\TMC\26-360011 Brooklyn, NY\26-360011-163559 TMC Weekday 1.xlsx",
    r"Contracts\NYC\NYCDOT\Peds\26-360021\26-360021-163698 Peds Weekday 1.xlsx",
    r"Private\Specials\Parking\25-310029 Parking Study.xlsx",
]


def main() -> None:
    picks = sys.argv[1:] or FILES
    n = 10
    reg = ReaderRegistry()
    for rel in picks:
        p = ROOT / rel if not Path(rel).is_absolute() else Path(rel)
        print("\n" + "#" * 100)
        print(f"# {p.name}")
        wb = reg.read(p.name, p.read_bytes())
        for s in wb.sheets:
            print(f"\n  SHEET {s.name!r} headers={s.headers}")
            print(f"  raw_rows (first {n}):")
            for row in s.raw_rows[:n]:
                print("     ", [str(c)[:16] for c in row])


if __name__ == "__main__":
    main()
