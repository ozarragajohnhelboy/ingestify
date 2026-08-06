"""Verify deliverable study-type catalog against sample files (detect vs expected)."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ingest.pipeline import get_pipeline  # noqa: E402

ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")
BACKEND_ROOT = Path(__file__).resolve().parents[1]
FIXTURE_ROOT = BACKEND_ROOT / "tests" / "fixtures" / "deliverable"
JS_CATALOG = (
    Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "deliverableStudyTypes.js"
)

# study_type_id -> relative path under ROOT (one sample per active catalog id)
SAMPLES: dict[str, str] = {
    "nyc-cod-drone": r"Contracts\NYC\CoD\Drone\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx",
    "nyc-cod-gap-study": r"Contracts\NYC\CoD\Gap Study\Gap Study\E Belt Line Road & S Northlake Rd-011.xls",
    "nyc-cod-peds": r"Contracts\NYC\CoD\Peds\Peds\#2025-90 Anita Street & Matilda Street-012.xlsx",
    "nyc-la-peds-bikes": r"Contracts\NYC\Louisana\Peds Bikes_specials\26-540008_Alexandria, LA.xlsx",
    "nyc-nycdot-bikes": r"Contracts\NYC\NYCDOT\Bikes\Ready for Upload 06.29\26-360066-164847 Weekday.xlsx",
    "nyc-nycdot-bikes-ebikes": r"Contracts\NYC\NYCDOT\Bikes Peds_Custom Template_client specific\Bikes Peds Ebikes\25-360169 - 162041 Weekend.xlsx",
    "nyc-nycdot-class": r"Contracts\NYC\NYCDOT\Class\26-360032\26-360032-163993 Day 1.xlsx",
    "nyc-nycdot-peds": r"Contracts\NYC\NYCDOT\Peds\26-360021\26-360021-163698 Peds Weekday 1.xlsx",
    "nyc-nycdot-peds-masterlist": str(FIXTURE_ROOT / "peds_masterlist_mini.xlsx"),
    "nyc-nycdot-tmc": r"Contracts\NYC\NYCDOT\TMC\26-360011 Brooklyn, NY\26-360011-163559 TMC Weekday 1.xlsx",
    "nyc-nycdot-volume": str(FIXTURE_ROOT / "nycdot_volume_nb_mini.xlsx"),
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

ASSET_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".pdf"}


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


def load_catalog() -> dict[str, dict[str, str]]:
    return {
        row["id"]: {
            "study": row["study"],
            "delivTypeName": row["delivTypeName"],
            "parserId": row["parserId"],
        }
        for row in load_catalog_rows()
    }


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


def _matches(expected: dict[str, str], detected: dict) -> bool:
    if not detected.get("ok"):
        return False
    role = str(detected.get("file_role") or "").lower()
    ext_id = str(detected.get("extractor_id") or "")
    if expected.get("parserId") == "project_asset" or expected.get("storeAsAsset"):
        return role == "asset" or ext_id == "project_asset"
    if role == "asset":
        return expected["delivTypeName"] in {"Other Final Deliverable", "Supporting file", "Project Asset"}
    if ext_id and ext_id == expected["parserId"]:
        return True
    # Custom bikes templates may detect as either sibling extractor.
    if expected["parserId"] == "contract_upload_bikes" and ext_id in {
        "contract_upload_bikes",
        "bikes_peds_modes",
    }:
        return True
    if expected["parserId"] in {"prn_fixed_width", "prn_lane_volume", "prn_class_fhwa13"} and ext_id in {
        "prn_fixed_width",
        "prn_lane_volume",
        "prn_class_fhwa13",
    }:
        return True
    # ATR family aliases
    if expected["parserId"] in {
        "class_channel_wide",
        "atr_volume_channel",
        "nds_adt_speed",
        "nyc_vehicle_class",
        "nycdot_volume",
        "manual_template",
    } and ext_id in {
        "class_channel_wide",
        "atr_volume_channel",
        "nds_adt_speed",
        "nyc_vehicle_class",
        "nds_class_bins",
        "nycdot_volume",
        "manual_template",
    }:
        return True
    if expected["parserId"] == "legacy_parse_adapter" and ext_id in {
        "legacy_parse_adapter",
        "traffix_tmc",
    }:
        return True
    det_type = str(detected.get("deliv_type_name") or "")
    return det_type.lower() == expected["delivTypeName"].lower()


def _asset_match(expected: dict[str, str], path: Path) -> bool:
    if expected.get("parserId") == "project_asset" or expected.get("storeAsAsset"):
        return True
    return (
        path.suffix.lower() in ASSET_EXTENSIONS
        and expected["delivTypeName"] in {"Other Final Deliverable", "Supporting file", "Project Asset"}
    )


def main() -> int:
    rows = load_catalog_rows()
    catalog = {
        row["id"]: {
            "study": row["study"],
            "delivTypeName": row["delivTypeName"],
            "parserId": row["parserId"],
        }
        for row in rows
    }
    missing_samples = sorted(set(catalog) - set(SAMPLES))
    if missing_samples:
        print("CATALOG ENTRIES WITHOUT SAMPLES:")
        for study_id in missing_samples:
            print(" ", study_id)

    pipe = get_pipeline(reload=True)
    missing: list[str] = []
    mismatches: list[dict] = []
    ok: list[str] = []

    for study_id, rel in SAMPLES.items():
        path = Path(rel) if Path(rel).is_absolute() or str(rel).startswith("tests") else ROOT / rel
        if not path.exists():
            missing.append(f"{study_id}: {rel}")
            continue
        if study_id not in catalog:
            missing.append(f"{study_id}: not in catalog")
            continue
        expected = catalog[study_id]
        if _asset_match(expected, path):
            ok.append(study_id)
            continue
        payload = path.read_bytes()
        hints = parsers_for_study(rows, expected["study"])
        try:
            wb = pipe.read(path.name, payload, detect_only=True)
            # Study-only UX: detect within the selected study's parser group.
            detected = pipe.detect(wb, extractor_hints=hints, strict_hints=True)
            if not detected.get("ok"):
                detected = pipe.detect(wb, fast_rank=True)
        except Exception as exc:
            if _asset_match(expected, path):
                ok.append(study_id)
                continue
            mismatches.append(
                {
                    "id": study_id,
                    "file": rel,
                    "expected": expected,
                    "error": str(exc),
                }
            )
            continue
        if _matches(expected, detected):
            ok.append(study_id)
        else:
            mismatches.append(
                {
                    "id": study_id,
                    "file": rel,
                    "expected": expected,
                    "detected_type": detected.get("deliv_type_name"),
                    "detected_parser": detected.get("extractor_id"),
                    "file_role": detected.get("file_role"),
                    "ok": detected.get("ok"),
                    "error": detected.get("error"),
                }
            )

    print(json.dumps({"ok": ok, "missing": missing, "mismatches": mismatches}, indent=2))
    print(f"OK {len(ok)} / missing {len(missing)} / mismatch {len(mismatches)}")
    return 1 if missing or mismatches or missing_samples else 0


if __name__ == "__main__":
    raise SystemExit(main())
