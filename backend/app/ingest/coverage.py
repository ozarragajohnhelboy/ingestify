"""Deliverable type Γåö config coverage matrix (debug / ops).

Add a row when introducing a new deliverable type or config plugin.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.deliverable.deliverable_types import DELIVERABLE_TYPE_NAMES
from app.ingest.extractors.config_schema import config_from_dict
from app.ingest.file_roles import PRIMARY_EXTENSIONS, SUPPLEMENTAL_EXTENSIONS

_CONFIG_DIR = Path(__file__).resolve().parent / "extractors" / "configs"

# Explicit notes for layouts that need legacy adapters or have no samples yet.
_TYPE_NOTES: dict[str, str] = {
    "ATR Volume": "Configs: atr_volume*, atr_volume_direction, classification, prn_*; NDS VOLUME/CLASS (15-min only) via nds_adt_speed (TIME blocks and Day-sheet AM/PM Period layout); Average Daily Volume/Class/Speed summaries via nds_average_daily; PRN.",
    "ATR Speed": "Configs: atr_speed, atr_speed_bins, nds_speed_bin_15min; NDS ADT via nds_adt_speed (MPH Input Data only when present — SPD/VOL/CLS derived sheets are never plotted; else 15-min SPD/VOL/CLS). Class-only NDS workbooks (no MPH) stay ATR Volume via the same CLS/VOL 15-min fallback.",
    "Turning Movement Count": "Configs: nds_tmc, tmc_long; complex NDS multi-sheet also via legacy_parse_adapter.",
    "Bikes and Peds": "Configs: bikes_peds, bikes_peds_screenline, contract_upload_bikes; NYCDOT Bikes Peds Ebikes DIR/Class/Sub-Class grids via nycdot_bikes_ebikes_grid; NYCDOT peds sidewalk grids via nycdot_peds_grid; MS3 ped crosswalk (Students by 5 min) via ms3_ped_crosswalk; Louisiana OD event rows via la_od_peds_bikes; NDS Screenline / Pedestrian & Bikes grids via nds_screenline_bikes_peds; NYS DTBPI interval CSV via nys_dtbpi_intervals; PDF/JPG sketches are supplemental.",
    "Parking": "Configs: parking_osp, parking_occupancy_zone; KMZ/PDF are supplemental.",
    "Drone": "Adapter: cod_drone_trip_gen (CoD trip generation IN/OUT + approach row). Config drone_trip_gen for simple tabular IN/OUT. PDF is supplemental.",
    "Synchro": "Config: synchro_tmc (Date/TIME/INTID + NBL..WBR CSV).",
    "Traffix": "Config: traffix_tmc for tabular; UTF-16 Traffix .txt via legacy_parse_adapter.",
    "PRN": "Configs: prn_atr_15min, prn_lane_volume, prn_class_fhwa13 + legacy PRN parser.",
    "Queue Length": "Config: queue_length (tabular). No samples in current Sample Deliverable Files folder.",
    "Travel Time": "Config: travel_time (tabular). No samples in current Sample Deliverable Files folder.",
    "Gap Studies": "Adapter: cod_gap_study — CoD direction tabs (EB/WB/NB/SB) with Gap Size (In Seconds) bins; Combined skipped. Safe gap seconds stored in payload. Fallback: paste-form Input NL/NT grids. Config: gap_study for tabular gaps. PDF is supplemental.",
    "Other Final Deliverable": "Config: manual_template + legacy_parse_adapter fallback.",
}


def _load_config_summaries() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not _CONFIG_DIR.is_dir():
        return rows
    for path in sorted(_CONFIG_DIR.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        cfg = config_from_dict(data)
        rows.append(
            {
                "id": cfg.id,
                "deliverable_type": cfg.deliverable_type,
                "priority": cfg.priority,
                "path": str(path.name),
                "required_headers": list(cfg.required_headers),
                "any_of_headers": list(cfg.any_of_headers),
            }
        )
    return rows


def coverage_report() -> dict[str, Any]:
    """Machine-readable coverage for UI/debug scripts."""
    configs = _load_config_summaries()
    by_type: dict[str, list[dict[str, Any]]] = {name: [] for name in DELIVERABLE_TYPE_NAMES}
    unknown: list[dict[str, Any]] = []
    for row in configs:
        dtype = row["deliverable_type"]
        if dtype in by_type:
            by_type[dtype].append(row)
        else:
            unknown.append(row)

    types = []
    for name in DELIVERABLE_TYPE_NAMES:
        cfgs = by_type[name]
        types.append(
            {
                "deliverable_type": name,
                "config_count": len(cfgs),
                "config_ids": [c["id"] for c in cfgs],
                "covered": len(cfgs) > 0,
                "notes": _TYPE_NOTES.get(name),
            }
        )

    missing = [t["deliverable_type"] for t in types if not t["covered"]]
    return {
        "ok": not missing,
        "deliverable_types": types,
        "missing_config_types": missing,
        "configs": configs,
        "unknown_config_types": unknown,
        "primary_extensions": sorted(PRIMARY_EXTENSIONS),
        "supplemental_extensions": sorted(SUPPLEMENTAL_EXTENSIONS),
        "adapters": [
            "ms3_ped_crosswalk",
            "la_od_peds_bikes",
            "nds_adt_speed",
            "cod_drone_trip_gen",
            "cod_gap_study",
            "nycdot_tmc_grid",
            "nycdot_peds_grid",
            "nycdot_bikes_ebikes_grid",
            "nyc_vehicle_class",
            "prn_fixed_width",
            "legacy_parse_adapter",
        ],
    }
