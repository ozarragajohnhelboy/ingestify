from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

if TYPE_CHECKING:
    from sqlalchemy.orm import Session
    from app.models.generator import DimJobTrans

_KIND_CLASS = "class"
_KIND_VOLUME = "volume"
_SITE_RE = re.compile(r"Site:\s*\[([^\]]+)\]\s*(.*)", re.IGNORECASE)
_INPUT_RE = re.compile(r"Input\s+([AB]):\s*\d+\s*-\s*(.*?)\s*-\s*Lane=\s*(\d+)", re.IGNORECASE)
_FILTER_RE = re.compile(r"Filter time:\s*(.+?)\s*=>\s*(.+?)\s*(?:\(\d+\))?\s*$", re.IGNORECASE)
_DATA_ROW_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}),(\d{2}:\d{2}),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\s*$")
_CLASS_DATA_ROW_RE = re.compile(r"^(\d{6})\s+(\d{4})\s+([12])\s+((?:\d+\s+){12}\d+)\s*$")
_DT_FORMATS = ["%H:%M %A, %B %d, %Y", "%H:%M %A, %b %d, %Y"]


def _read_lines(path: str | Path) -> list[str]:
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []


def _parse_mc_datetime(value: str) -> datetime | None:
    value = value.strip().rstrip(",")
    for fmt in _DT_FORMATS:
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            pass
    return None


def _parse_volume_dt(date_str: str, time_str: str) -> datetime | None:
    if time_str == "24:00":
        try:
            base = datetime.strptime(date_str, "%Y-%m-%d")
        except ValueError:
            return None
        return (base + timedelta(days=1)).replace(tzinfo=timezone.utc)
    try:
        return datetime.strptime(f"{date_str} {time_str}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _parse_class_dt(yymmdd: str, hhmm: str) -> datetime | None:
    if hhmm == "2400":
        try:
            base = datetime.strptime(yymmdd, "%y%m%d")
        except ValueError:
            return None
        return (base + timedelta(days=1)).replace(tzinfo=timezone.utc)
    try:
        return datetime.strptime(yymmdd + hhmm, "%y%m%d%H%M").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _movement_from_input_a(desc: str | None) -> str:
    text = (desc or "").strip().lower()
    if "north bound" in text or "northbound" in text:
        return "NT"
    if "south bound" in text or "southbound" in text:
        return "ST"
    if "east bound" in text or "eastbound" in text:
        return "ET"
    if "west bound" in text or "westbound" in text:
        return "WT"
    return "ST"


def detect_mc_txt_kind(path: str | Path) -> Literal["class", "volume"] | None:
    lines = [line.strip() for line in _read_lines(path) if line.strip()]
    if not lines:
        return None
    window = lines[:20]
    if any(line.startswith("*BEGIN") for line in window):
        return _KIND_CLASS
    if any(_CLASS_DATA_ROW_RE.match(line) for line in window):
        return _KIND_CLASS
    text = "\n".join(window).lower()
    if "event list report" in text or "column legend:" in text:
        return _KIND_VOLUME
    return None


def parse_mc_volume_txt_file(path: str | Path) -> dict[str, Any] | None:
    lines = _read_lines(path)
    if not lines:
        return None

    meta: dict[str, Any] = {
        "kind": _KIND_VOLUME,
        "source_file": Path(path).name,
        "site_id": "",
        "site_name": "",
        "channel_a_desc": "A",
        "channel_b_desc": "B",
        "filter_start": None,
        "filter_end": None,
        "rows": [],
    }

    in_data = False
    rows: list[dict[str, Any]] = []

    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue
        match = _SITE_RE.match(stripped)
        if match:
            meta["site_id"] = match.group(1).strip()
            meta["site_name"] = match.group(2).strip()
            continue
        match = _INPUT_RE.match(stripped)
        if match:
            if match.group(1).upper() == "A":
                meta["channel_a_desc"] = match.group(2).strip()
            else:
                meta["channel_b_desc"] = match.group(2).strip()
            continue
        match = _FILTER_RE.match(stripped)
        if match:
            meta["filter_start"] = _parse_mc_datetime(match.group(1))
            meta["filter_end"] = _parse_mc_datetime(match.group(2))
            continue
        if stripped.lower().startswith("column legend:"):
            in_data = True
            continue
        if stripped.lower().startswith("in profile:"):
            in_data = False
            continue
        if not in_data:
            continue
        match = _DATA_ROW_RE.match(stripped)
        if not match:
            continue
        interval_start = _parse_volume_dt(match.group(1), match.group(2))
        if interval_start is None:
            continue
        rows.append(
            {
                "interval_start": interval_start,
                "date_str": match.group(1),
                "time_str": match.group(2),
                "channel_a": max(0, int(float(match.group(3)))),
                "channel_b": max(0, int(float(match.group(4)))),
            }
        )

    if not rows:
        return None

    meta["rows"] = rows
    return meta


def parse_mc_class_txt_file(path: str | Path) -> dict[str, Any] | None:
    lines = _read_lines(path)
    if not lines:
        return None

    rows: list[dict[str, Any]] = []
    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("*"):
            continue
        match = _CLASS_DATA_ROW_RE.match(stripped)
        if not match:
            continue
        interval_start = _parse_class_dt(match.group(1), match.group(2))
        if interval_start is None:
            continue
        class_counts = [int(value) for value in match.group(4).split()]
        if len(class_counts) != 13:
            continue
        rows.append(
            {
                "interval_start": interval_start,
                "direction": int(match.group(3)),
                "class_counts": class_counts,
            }
        )

    if not rows:
        return None

    return {"kind": _KIND_CLASS, "source_file": Path(path).name, "site_name": Path(path).stem, "rows": rows}


def parse_mc_txt_file(path: str | Path) -> dict[str, Any] | None:
    kind = detect_mc_txt_kind(path)
    if kind == _KIND_CLASS:
        return parse_mc_class_txt_file(path)
    if kind == _KIND_VOLUME:
        return parse_mc_volume_txt_file(path)
    return parse_mc_volume_txt_file(path) or parse_mc_class_txt_file(path)


def normalize_mc_txt_rows(parsed: dict[str, Any]) -> list[dict[str, Any]]:
    kind = parsed.get("kind")
    site_name = parsed.get("site_name") or Path(parsed.get("source_file") or "").stem
    if kind == _KIND_CLASS:
        rows: list[dict[str, Any]] = []
        for row in parsed.get("rows", []):
            direction = int(row.get("direction") or 1)
            movement = f"DIR{direction}"
            for class_idx, count_val in enumerate(row.get("class_counts") or [], start=1):
                count = max(0, int(count_val or 0))
                if not count:
                    continue
                rows.append(
                    {
                        "interval_start": row.get("interval_start"),
                        "movement": movement,
                        "types": [f"FHWA{class_idx}"],
                        "count_value": count,
                        "entry_name": site_name,
                        "exit_name": site_name,
                        "payload": {"source_type": "mc_txt", "direction": direction, "class_number": class_idx},
                    }
                )
        return rows

    movement = _movement_from_input_a(parsed.get("channel_a_desc"))
    rows = []
    for row in parsed.get("rows", []):
        rows.append(
            {
                "interval_start": row.get("interval_start"),
                "movement": movement,
                "types": [],
                "count_value": max(0, int(row.get("channel_a") or 0)),
                "entry_name": site_name,
                "exit_name": site_name,
                "payload": {
                    "source_type": "mc_txt",
                    "date_str": row.get("date_str"),
                    "time_str": row.get("time_str"),
                    "channel": "A",
                    "channel_b": max(0, int(row.get("channel_b") or 0)),
                },
            }
        )
    return rows


def build_mc_process_result(path: str | Path) -> dict[str, Any] | None:
    parsed = parse_mc_txt_file(path)
    if not parsed:
        return None
    rows = normalize_mc_txt_rows(parsed)
    kind = parsed.get("kind") or detect_mc_txt_kind(path)
    return {
        "kind": kind,
        "source_file": parsed.get("source_file") or Path(path).name,
        "site_name": parsed.get("site_name") or Path(path).stem,
        "row_count": len(rows),
        "meta": {k: v for k, v in parsed.items() if k != "rows"},
        "rows": rows,
    }


def ingest_mc_txt_rows(db: "Session", run: "DimJobTrans", source: dict, parsed: dict) -> int:
    from app.services import job_trans_store

    object_name = source.get("object_name") or parsed.get("source_file")
    job_trans_store.sync_project_identity_from_source(db, run, object_name)
    dim = job_trans_store.create_dim_job_trans(
        db,
        run=run,
        source="mc_txt",
        object_name=object_name,
        object_etag=source.get("object_etag"),
        file_size_bytes=source.get("file_size_bytes"),
        capture_date=parsed.get("filter_start"),
        parsing_method="metrocount_txt_volume",
        status="downloaded",
        error_message=None,
        payload={
            "kind": _KIND_VOLUME,
            "site_id": parsed.get("site_id"),
            "site_name": parsed.get("site_name"),
            "channel_a_desc": parsed.get("channel_a_desc"),
            "channel_b_desc": parsed.get("channel_b_desc"),
            "filter_start": parsed.get("filter_start").isoformat() if parsed.get("filter_start") else None,
            "filter_end": parsed.get("filter_end").isoformat() if parsed.get("filter_end") else None,
            "interval_count": len(parsed.get("rows", [])),
        },
    )
    return job_trans_store.insert_mc_txt_transactions(db, dim=dim, rows=normalize_mc_txt_rows({**parsed, "kind": _KIND_VOLUME}))


def ingest_mc_class_txt_rows(db: "Session", run: "DimJobTrans", source: dict, parsed: dict) -> int:
    from app.services import job_trans_store

    object_name = source.get("object_name") or parsed.get("source_file")
    site_name = parsed.get("site_name") or Path(object_name).stem
    job_trans_store.sync_project_identity_from_source(db, run, object_name)
    dim = job_trans_store.create_dim_job_trans(
        db,
        run=run,
        source="mc_txt",
        object_name=object_name,
        object_etag=source.get("object_etag"),
        file_size_bytes=source.get("file_size_bytes"),
        capture_date=parsed.get("rows", [{}])[0].get("interval_start") if parsed.get("rows") else None,
        parsing_method="metrocount_txt_class",
        status="downloaded",
        error_message=None,
        payload={"kind": _KIND_CLASS, "site_name": site_name, "interval_count": len(parsed.get("rows", []))},
    )
    return job_trans_store.insert_mc_txt_transactions(db, dim=dim, rows=normalize_mc_txt_rows({**parsed, "kind": _KIND_CLASS, "site_name": site_name}))


def process_mc_txt_file(path: str | Path) -> dict[str, Any] | None:
    return build_mc_process_result(path)
