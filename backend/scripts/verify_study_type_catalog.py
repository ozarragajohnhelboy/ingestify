"""Verify deliverable study-type catalog against sample files (detect vs expected)."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ingest.pipeline import get_pipeline  # noqa: E402

ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")
JS_CATALOG = (
    Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "deliverableStudyTypes.js"
)

# study_type_id -> relative path under ROOT
SAMPLES: dict[str, str] = {
    # Contracts · NYC · CoD
    "nyc-cod-drone": r"Contracts\NYC\CoD\Drone\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx",
    "nyc-cod-gap-study": r"Contracts\NYC\CoD\Gap Study\Gap Study\E Belt Line Road & S Northlake Rd-011.xls",
    "nyc-cod-safe-gap": r"Contracts\NYC\CoD\Gap Study\Safe Gap Computation\Safe Gap Time Computation - 011.xlsx",
    "nyc-cod-peds": r"Contracts\NYC\CoD\Peds\Peds\#2025-90 Anita Street & Matilda Street-012.xlsx",
    "nyc-cod-peds-exposure": r"Contracts\NYC\CoD\Peds\Exposure Index\#2025-90 Anita St & Matilda St - 012.xlsx",
    "nyc-cod-peds-criteria": r"Contracts\NYC\CoD\Peds\Additional Criteria\#2025-90 Anita St & Matilda St-012.xls",
    "nyc-cod-peds-bikes": r"Contracts\NYC\CoD\Peds and Bikes\Delmar Ave & Monticello Ave - 017.xlsx",
    "nyc-cod-speed": r"Contracts\NYC\CoD\Speed\Brockham Cir_NO Seco Blvd-046.xls",
    "nyc-cod-tmc": r"Contracts\NYC\CoD\TMC\S Lancaster Ave_Southern Gateway Park W Dwy & S R L Thornton Freeway Service Rd WB - 002_Weekday - Day 1.xlsx",
    "nyc-cod-volume": r"Contracts\NYC\CoD\Volume\Coles Manor Pl_NO N Carroll Ave-005.xls",
    # NYC · Louisiana
    "nyc-la-peds-bikes": r"Contracts\NYC\Louisana\Peds Bikes_specials\26-540008_Alexandria, LA.xlsx",
    "nyc-la-volume-prn": r"Contracts\NYC\Louisana\Volume PRN\571000435.PRN",
    # NYC · NYCDOT
    "nyc-nycdot-bikes": r"Contracts\NYC\NYCDOT\Bikes\Ready for Upload 06.29\26-360066-164847 Weekday.xlsx",
    "nyc-nycdot-bikes-peds": r"Contracts\NYC\NYCDOT\Bikes Peds_Custom Template_client specific\Bikes Peds\26-360072-164188 Bikes Weekday 1.xlsx",
    "nyc-nycdot-bikes-ebikes": r"Contracts\NYC\NYCDOT\Bikes Peds_Custom Template_client specific\Bikes Peds\26-360072-164188 Bikes Weekday 1.xlsx",
    "nyc-nycdot-class": r"Contracts\NYC\NYCDOT\Class\26-360032\26-360032-163993 Day 1.xlsx",
    "nyc-nycdot-peds": r"Contracts\NYC\NYCDOT\Peds\26-360021\26-360021-163698 Peds Weekday 1.xlsx",
    "nyc-nycdot-peds-masterlist": r"Contracts\NYC\NYCDOT\Peds Masterlist\Master List 2025.xls",
    "nyc-nycdot-tmc": r"Contracts\NYC\NYCDOT\TMC\26-360011 Brooklyn, NY\26-360011-163559 TMC Weekday 1.xlsx",
    "nyc-nycdot-volume": r"Contracts\NYC\NYCDOT\Volume\26-360073 Queens, NY\164971 NB.xlsx",
    # NYC · Oregon
    "nyc-oregon-tmc": r"Contracts\NYC\Oregon\TMC\999110998.xlsx",
    "nyc-oregon-vol-class": r"Contracts\NYC\Oregon\Vol Class\12190.PRN",
    # NYS · MaineDOT
    "nys-mainedot-class": r"Contracts\NYS\MaineDOT\Class\230503006405_N11.PRN",
    "nys-mainedot-volume": r"Contracts\NYS\MaineDOT\Volume\233122009012_SW1.PRN",
    # NYS · PennDOT
    "nys-penndot-class-bidir": r"Contracts\NYS\PennDOT\Class\Bidirectional\19284N.PRN",
    "nys-penndot-class-criss": r"Contracts\NYS\PennDOT\Class\Criss cross\11394E1.PRN",
    "nys-penndot-vol-one-tube": r"Contracts\NYS\PennDOT\Volume\One Tube\392884.PRN",
    "nys-penndot-vol-one-bound": r"Contracts\NYS\PennDOT\Volume\One Tube Per Bound\403186.PRN",
    "nys-penndot-vol-two-tube": r"Contracts\NYS\PennDOT\Volume\Two Tube\18040.PRN",
    # NYS · Regulars
    "nys-regulars-class": r"Contracts\NYS\Regulars\Class\Uploaded 6-12\520041000000_E11.xlsx",
    "nys-regulars-volume": r"Contracts\NYS\Regulars\Volume\Uploaded 6 - 23\833108000000_N11.xlsx",
    # NYS · Specials
    "nys-specials-aerials": r"Contracts\NYS\Specials\Aerials\Aerial\001 & 002 - Northbound.jpg",
    "nys-specials-adt-bundle": r"Contracts\NYS\Specials\Average Daily Volume, Class, Speed\82_4073.xlsx",
    "nys-specials-class-old": r"Contracts\NYS\Specials\Class & Speed (Old Template)\82_5241_Class.xls",
    "nys-specials-speed-old": r"Contracts\NYS\Specials\Class & Speed (Old Template)\82_5241_Speed.xls",
    "nys-specials-dutchess": r"Contracts\NYS\Specials\Dutchess template\Dutchess Final Data Template V2.xlsx",
    "nys-specials-parking": r"Contracts\NYS\Specials\Parking\25-510072\Deliverable\25-510072 PKG.xlsx",
    "nys-specials-peds-bikes": r"Contracts\NYS\Specials\Peds and Bikes\26-510016 Ellicottville, NY\MM0BPR000164RPBPI04282026.xlsx",
    "nys-specials-screenline": r"Contracts\NYS\Specials\Screenline\Deliverables\26-380034-001RPBPI6162026.xlsx",
    "nys-specials-speed-vol-old": r"Contracts\NYS\Specials\Speed (Old Template)\25-510080-011_Speed_Volume.xls",
    "nys-specials-tmc": r"Contracts\NYS\Specials\TMC\26-510037 Watervliet, NY\26-510037-001 5th Ave & 19th St_SR 2-.xlsx",
    # Ohio
    "ohio-may-county": r"Contracts\Ohio\May\Morgan.xlsx",
    # Private
    "private-class": r"Private\Class\26-100004\26-100004-001_Class_Mary L Ct EO 2nd St.xlsx",
    "private-volume": r"Private\Volume\26-470014 Vol\26-470014-001_Volume_University Dr US 380 EO Valleyfield Way VIP Hair Extensions & Beauty Access Dwy.xlsx",
    "private-tmc": r"Private\TMC\26-780108\26-780108-001 Beech St & E Raab Rd.xlsx",
    "private-tmc-synchro": r"Private\TMC\26-780108\26-780108Synchro_AM.csv",
    "private-tmc-traffix": r"Private\TMC\26-780108\26-780108Traffix_AM.txt",
    "private-tmc-fdot-sketch": r"Private\TMC\TMC with sketch FDOT\25-120570-005 US 98_US 27 & Sparrow Ave_Jeri Kay Ln_FDOT.xlsx",
    "private-speed-adt-speed": r"Private\Speed (New Template)\26-020126 & 26-020127 (Long Beach, CA)\ADT\26-020127-002_Speed_McGowen St Bet Brizendine Ave & Worsham Ave.xlsx",
    "private-speed-tmc": r"Private\Speed (New Template)\26-020126 & 26-020127 (Long Beach, CA)\TMC\26-020126-001 Worsham Ave & E Conant St.xlsx",
    "private-specials-parking": r"Private\Specials\Parking\25-260223 PKG.xlsx",
    "private-specials-parking-hourly": r"Private\Specials\Parking\25-310029 Parking Study.xlsx",
    "private-specials-screenline": r"Private\Specials\Screenline (Bikes and Peds)\26-020140-002.xls",
    "private-nrt-ewns-labella": r"Private\Non-regular-template Deliverables\EWNS LaBella\Output Files EWNS\26-380001-001 SR 9A_Saw Mill River Rd & Lake Ave_(EWNS Format).xlsx",
    "private-nrt-ewns-labella-synchro": r"Private\Non-regular-template Deliverables\EWNS LaBella\Output Files EWNS\26-380001Synchro_AM.csv",
    "private-nrt-ewns-labella-traffix": r"Private\Non-regular-template Deliverables\EWNS LaBella\Output Files EWNS\26-380001Traffix_AM.txt",
    "private-nrt-kimley-horn": r"Private\Non-regular-template Deliverables\Kimley Horn UTurn First\25-130382-001 Broadway Ave_Plantation Oaks Blvd & US 1_FDOT.xlsx",
    "private-nrt-kloa-peak": r"Private\Non-regular-template Deliverables\KLOA Global Peak Hours\Output Files Global Peak\26-780013-001 Waverly Dr & SR 58_Summit St.xlsx",
    "private-nrt-kloa-peak-synchro": r"Private\Non-regular-template Deliverables\KLOA Global Peak Hours\Output Files Global Peak\26-780013Synchro_AM.csv",
    "private-nrt-kloa-peak-traffix": r"Private\Non-regular-template Deliverables\KLOA Global Peak Hours\Output Files Global Peak\26-780013Traffix_AM.txt",
    "private-nrt-matric-dallas": r"Private\Non-regular-template Deliverables\Matric Tab Dallas\TMC\26-470013-001 US 380_W University Dr Median Opening & E_O Valleyfield Way_VIP Hair Extensions & Beauty Access Dwy.xlsx",
    "private-nrt-north-cal": r"Private\Non-regular-template Deliverables\North Cal Blue Tabs\25-010107-001 Via Del Amo & Camino Del Avion.xlsx",
    "private-nrt-ntwd-tmc": r"Private\Non-regular-template Deliverables\NTWD Pink Template\26-120066-001 Country Hallow Dr West & W Waters Ave_CR 584_FDOT.xlsx",
    "private-nrt-ntwd-synchro": r"Private\Non-regular-template Deliverables\NTWD Pink Template\26-120066Synchro_AM.csv",
    "private-nrt-ntwd-traffix": r"Private\Non-regular-template Deliverables\NTWD Pink Template\26-120066Traffix_AM.txt",
    "private-nrt-nv5-hourly": r"Private\Non-regular-template Deliverables\NV5 Hourly Tab\26-180016-001 Ashford Dunwoody Rd NE & Lake Hearn Dr NE_Atlanta ABM Office Dwy_GDOT.xlsx",
    "private-nrt-nv5-hourly-synchro": r"Private\Non-regular-template Deliverables\NV5 Hourly Tab\26-180016Synchro_AM.csv",
    "private-nrt-nv5-hourly-traffix": r"Private\Non-regular-template Deliverables\NV5 Hourly Tab\26-180016Traffix_AM.txt",
    "private-nrt-pape-dawson": r"Private\Non-regular-template Deliverables\Pape Dawson TMC\26-450017.xlsm",
    "private-nrt-hourly-total-tab": r"Private\Non-regular-template Deliverables\TMC Hourly Data in Total Tab\26-120037-001 28th St N & MCI Dr_FDOT.xlsx",
    # Special Projects
    "special-parking-study": r"Special Projects\Parking\25-310029 (Upper Darby Township, PA)\25-310029 Parking Study.xlsx",
}

ASSET_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".pdf"}


def load_catalog() -> dict[str, dict[str, str]]:
    text = JS_CATALOG.read_text(encoding="utf-8")
    rows = re.findall(
        r'\{\s*id:\s*"([^"]+)"[^}]*delivTypeName:\s*"([^"]+)"[^}]*parserId:\s*"([^"]+)"',
        text,
        flags=re.S,
    )
    return {study_id: {"delivTypeName": name, "parserId": parser} for study_id, name, parser in rows}


def _matches(expected: dict[str, str], detected: dict) -> bool:
    if not detected.get("ok"):
        return False
    role = str(detected.get("file_role") or "").lower()
    if role == "asset":
        return expected["delivTypeName"] == "Other Final Deliverable"
    ext_id = str(detected.get("extractor_id") or "")
    if ext_id and ext_id == expected["parserId"]:
        return True
    # Custom bikes templates may detect as either sibling extractor.
    if expected["parserId"] == "contract_upload_bikes" and ext_id in {
        "contract_upload_bikes",
        "bikes_peds_modes",
    }:
        return True
    det_type = str(detected.get("deliv_type_name") or "")
    return det_type.lower() == expected["delivTypeName"].lower()


def _asset_match(expected: dict[str, str], path: Path) -> bool:
    return (
        path.suffix.lower() in ASSET_EXTENSIONS
        and expected["delivTypeName"] == "Other Final Deliverable"
    )


def main() -> int:
    catalog = load_catalog()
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
        path = ROOT / rel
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
        try:
            wb = pipe.read(path.name, payload)
            detected = pipe.detect(wb)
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

    print(json.dumps({"ok": len(ok), "missing": len(missing), "mismatch": len(mismatches)}, indent=2))
    if missing:
        print("\nMISSING FILES:")
        for row in missing:
            print(" ", row)
    if missing_samples:
        print("\nMISSING SAMPLES FOR CATALOG:")
        for study_id in missing_samples:
            print(" ", study_id)
    if mismatches:
        print("\nMISMATCHES:")
        for row in mismatches:
            print(json.dumps(row, indent=2))
    return 1 if missing or mismatches or missing_samples else 0


if __name__ == "__main__":
    raise SystemExit(main())
