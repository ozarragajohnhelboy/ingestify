"""Verify study-only selection: each sample auto-picks the right parser within its study group."""
from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ingest.pipeline import get_pipeline  # noqa: E402
from app.services.deliverable_store import (  # noqa: E402
    _expand_extractor_hints,
    detect_deliverable_files,
)

ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")
JS_CATALOG = (
    Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "deliverableStudyTypes.js"
)

# catalog id -> sample path (same coverage as verify_study_type_catalog.py)
SAMPLES: dict[str, str] = {
    "nyc-cod-drone": r"Contracts\NYC\CoD\Drone\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx",
    "nyc-cod-gap-study": r"Contracts\NYC\CoD\Gap Study\Gap Study\E Belt Line Road & S Northlake Rd-011.xls",
    "nyc-cod-peds": r"Contracts\NYC\CoD\Peds\Peds\#2025-90 Anita Street & Matilda Street-012.xlsx",
    "nyc-la-peds-bikes": r"Contracts\NYC\Louisana\Peds Bikes_specials\26-540008_Alexandria, LA.xlsx",
    "nyc-nycdot-bikes": r"Contracts\NYC\NYCDOT\Bikes\Ready for Upload 06.29\26-360066-164847 Weekday.xlsx",
    "nyc-nycdot-bikes-ebikes": r"Contracts\NYC\NYCDOT\Bikes Peds_Custom Template_client specific\Bikes Peds Ebikes\25-360169 - 162041 Weekend.xlsx",
    "nyc-nycdot-class": r"Contracts\NYC\NYCDOT\Class\26-360032\26-360032-163993 Day 1.xlsx",
    "nyc-nycdot-peds": r"Contracts\NYC\NYCDOT\Peds\26-360021\26-360021-163698 Peds Weekday 1.xlsx",
    "nyc-nycdot-tmc": r"Contracts\NYC\NYCDOT\TMC\26-360011 Brooklyn, NY\26-360011-163559 TMC Weekday 1.xlsx",
    "nyc-nycdot-volume": r"Contracts\NYC\NYCDOT\Volume\26-360073 Queens, NY\164971 NB.xlsx",
    "nys-specials-adt-bundle": r"Contracts\NYS\Specials\Average Daily Volume, Class, Speed\82_4073.xlsx",
    "nys-specials-dutchess": r"Contracts\NYS\Specials\Dutchess template\Dutchess Final Data Template V2.xlsx",
    "nys-specials-parking": r"Contracts\NYS\Specials\Parking\25-510072\Deliverable\25-510072 PKG.xlsx",
    "ohio-may-county": r"Contracts\Ohio\May\Morgan.xlsx",
    "private-specials-parking": r"Private\Specials\Parking\25-260223 PKG.xlsx",
    "special-parking-study": r"Special Projects\Parking\25-310029 (Upper Darby Township, PA)\25-310029 Parking Study.xlsx",
    "class-channel": r"Contracts\NYS\Regulars\Class\Uploaded 6-12\520041000000_E11.xlsx",
    "volume-channel": r"Contracts\NYS\Regulars\Volume\Uploaded 6 - 23\833108000000_N11.xlsx",
    "class-prn": r"Contracts\NYC\PennDOT\CLASS Study\19284 (Bidirectional)\Final Deliverable\19284N.PRN",
    "volume-prn": r"Contracts\NYC\PennDOT\VOLUME Study\392884 (One tube Setup)\Final Deliverable\392884.PRN",
    "adt-speed": r"Contracts\NYC\CoD\Speed\Brockham Cir_NO Seco Blvd-046.xls",
    "adt-volume": r"Contracts\NYC\CoD\Volume\Coles Manor Pl_NO N Carroll Ave-005.xls",
    "tmc": r"Contracts\NYS\Specials\TMC\26-510037 Watervliet, NY\26-510037-001 5th Ave & 19th St_SR 2-.xlsx",
    "tmc-synchro": r"Contracts\NYS\Specials\TMC\26-510037 Watervliet, NY\26-510037Synchro_AM.csv",
    "tmc-traffix": r"Contracts\NYS\Specials\TMC\26-510037 Watervliet, NY\26-510037Traffix_AM.txt",
    "peds-bikes-screenline": r"Contracts\NYS\Specials\Peds and Bikes\26-510016 Ellicottville, NY\MM0BPR000164RPBPI04282026.xlsx",
    "project-asset": r"Contracts\NYS\Specials\Aerials\Aerial\001 & 002 - Northbound.jpg",
}


def load_catalog_rows() -> list[dict[str, str]]:
    text = JS_CATALOG.read_text(encoding="utf-8")
    rows = []
    for match in re.finditer(
        r'\{\s*id:\s*"([^"]+)"[^}]*?study:\s*"([^"]+)"[^}]*?delivTypeName:\s*"([^"]+)"[^}]*?parserId:\s*"([^"]+)"',
        text,
        flags=re.S,
    ):
        rows.append(
            {
                "id": match.group(1),
                "study": match.group(2),
                "delivTypeName": match.group(3),
                "parserId": match.group(4),
            }
        )
    return rows


def parsers_for_study(rows: list[dict[str, str]], study: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for row in rows:
        if row["study"] != study:
            continue
        parser = row["parserId"]
        if parser in seen:
            continue
        seen.add(parser)
        out.append(parser)
    return out


def _ok_match(expected_parser: str, detected: dict) -> bool:
    if not detected.get("ok"):
        return False
    role = str(detected.get("file_role") or "").lower()
    ext_id = str(detected.get("extractor_id") or "")
    if expected_parser == "project_asset":
        return role == "asset" or ext_id == "project_asset"
    if role == "asset":
        return False
    if ext_id == expected_parser:
        return True
    if expected_parser == "contract_upload_bikes" and ext_id in {
        "contract_upload_bikes",
        "bikes_peds_modes",
    }:
        return True
    if expected_parser.startswith("prn_") and ext_id.startswith("prn_"):
        return True
    return False


def main() -> int:
    rows = load_catalog_rows()
    by_id = {row["id"]: row for row in rows}
    pipe = get_pipeline(reload=True)

    missing: list[str] = []
    mismatches: list[dict] = []
    ok: list[dict] = []

    for catalog_id, rel in SAMPLES.items():
        path = ROOT / rel
        if not path.exists():
            missing.append(f"{catalog_id}: {rel}")
            continue
        row = by_id.get(catalog_id)
        if not row:
            missing.append(f"{catalog_id}: not in catalog")
            continue
        study = row["study"]
        expected_parser = row["parserId"]
        hints = parsers_for_study(rows, study)

        if expected_parser == "project_asset" or path.suffix.lower() in {
            ".jpg",
            ".jpeg",
            ".png",
            ".gif",
            ".pdf",
        }:
            detected_rows = detect_deliverable_files(
                None,
                project_code="26-000000",
                files=[(path.name, path.read_bytes())],
                extractor_hints=[hints],
            )
            detected = detected_rows[0] if detected_rows else {}
            if _ok_match(expected_parser, detected) or detected.get("file_role") == "asset":
                ok.append(
                    {
                        "id": catalog_id,
                        "study": study,
                        "hints": hints,
                        "detected_parser": detected.get("extractor_id") or "asset",
                    }
                )
            else:
                mismatches.append(
                    {
                        "id": catalog_id,
                        "study": study,
                        "file": rel,
                        "hints": hints,
                        "expected_parser": expected_parser,
                        "detected": detected,
                    }
                )
            continue

        payload = path.read_bytes()
        try:
            # Mimic UI: strict detect within the study's parser group.
            expanded = _expand_extractor_hints(hints)
            wb = pipe.read(path.name, payload, detect_only=True)
            detected = pipe.detect(wb, extractor_hints=expanded, strict_hints=True)
            if not detected.get("ok"):
                detected = pipe.detect(wb, fast_rank=True)
        except Exception as exc:
            mismatches.append(
                {
                    "id": catalog_id,
                    "study": study,
                    "file": rel,
                    "hints": hints,
                    "expected_parser": expected_parser,
                    "error": str(exc),
                }
            )
            continue

        if _ok_match(expected_parser, detected):
            ok.append(
                {
                    "id": catalog_id,
                    "study": study,
                    "hints": hints,
                    "detected_parser": detected.get("extractor_id"),
                    "detected_type": detected.get("deliv_type_name"),
                }
            )
        else:
            mismatches.append(
                {
                    "id": catalog_id,
                    "study": study,
                    "file": rel,
                    "hints": hints,
                    "expected_parser": expected_parser,
                    "detected_type": detected.get("deliv_type_name"),
                    "detected_parser": detected.get("extractor_id"),
                    "ok": detected.get("ok"),
                    "error": detected.get("error"),
                }
            )

    # Summary by study group
    by_study: dict[str, list[str]] = defaultdict(list)
    for item in ok:
        by_study[item["study"]].append(item["id"])

    print(
        json.dumps(
            {
                "ok_count": len(ok),
                "mismatch_count": len(mismatches),
                "missing_count": len(missing),
                "by_study": {k: sorted(v) for k, v in sorted(by_study.items())},
                "missing": missing,
                "mismatches": mismatches,
                "ok": ok,
            },
            indent=2,
        )
    )
    print(f"OK {len(ok)} / missing {len(missing)} / mismatch {len(mismatches)}")
    return 1 if missing or mismatches else 0


if __name__ == "__main__":
    raise SystemExit(main())
