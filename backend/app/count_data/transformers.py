"""Format-specific transformers: parse_summary rows → CountObservation list."""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Callable

from app.count_data.lookups import fhwa_class_number_from_text
from app.count_data.types import CountObservation
from app.deliverable.deliverable_parse import ParsedDeliverable

TransformFn = Callable[[ParsedDeliverable], list[CountObservation]]


def _parse_ts(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None


def _dec(value: Any) -> Decimal | None:
    if value is None or str(value).strip() == "":
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def _row_worksheet(row: dict[str, Any], *, default: str | None = None) -> str | None:
    for key in ("worksheet", "sheet", "sheet_name"):
        raw = row.get(key)
        if raw is not None and str(raw).strip():
            return str(raw).strip()
    return default


def _expand_counts_row(
    row: dict[str, Any],
    *,
    default_metric: str = "Volume Count",
    default_class: str | None = None,
    default_worksheet: str | None = None,
    source_file: str | None = None,
    default_timestamp: datetime | None = None,
) -> list[CountObservation]:
    ts = _parse_ts(row.get("interval") or row.get("obs_timestamp"))
    if ts is None:
        ts = _timestamp_from_period(row.get("period"), default_timestamp)
    if ts is None:
        return []
    worksheet = _row_worksheet(row, default=default_worksheet)
    out: list[CountObservation] = []
    counts = row.get("counts")
    if isinstance(counts, dict):
        for code, raw in counts.items():
            val = _dec(raw)
            if val is None:
                continue
            # Volume / movement maps (PRN volume, Traffix, …) are not vehicle-typed.
            out.append(
                CountObservation(
                    obs_timestamp=ts,
                    value=val,
                    movement_code=str(code).upper(),
                    class_code=default_class,
                    metric_name=default_metric,
                    worksheet=worksheet,
                    source_file=source_file,
                )
            )
        return out
    class_counts = row.get("class_counts")
    if isinstance(class_counts, dict):
        movement = row.get("direction") or row.get("movement")
        for code, raw in class_counts.items():
            val = _dec(raw)
            if val is None:
                continue
            fhwa = None
            match = re.fullmatch(r"FHWA(\d{1,2})", str(code).upper())
            if match:
                fhwa = int(match.group(1))
            out.append(
                CountObservation(
                    obs_timestamp=ts,
                    value=val,
                    movement_code=str(movement).upper() if movement else None,
                    class_code=str(code),
                    fhwa_class_number=fhwa,
                    metric_name=default_metric,
                    worksheet=worksheet,
                    source_file=source_file,
                )
            )
        return out
    # ALG channel / generic value maps
    values = row.get("values")
    if isinstance(values, dict):
        channel = row.get("channel")
        for code, raw in values.items():
            val = _dec(raw)
            if val is None:
                continue
            label = str(code).upper()
            movement = None
            class_code = default_class
            fhwa = None
            if label == "VOLUME":
                movement = f"CH_{channel}" if channel else None
            elif label.startswith("CLASS_"):
                class_code = label
                movement = f"CH_{channel}" if channel else None
                fhwa = fhwa_class_number_from_text(label)
            else:
                movement = label
            out.append(
                CountObservation(
                    obs_timestamp=ts,
                    value=val,
                    movement_code=movement,
                    class_code=class_code,
                    fhwa_class_number=fhwa,
                    metric_name=default_metric,
                    worksheet=worksheet,
                    source_file=source_file,
                )
            )
        return out
    movement = row.get("movement") or row.get("movement_code")
    raw_count = row.get("count")
    if raw_count is None:
        raw_count = row.get("value")
    count = _dec(raw_count)
    if count is not None:
        class_code = row.get("class_code") if row.get("class_code") not in (None, "") else default_class
        out.append(
            CountObservation(
                obs_timestamp=ts,
                value=count,
                movement_code=str(movement).upper() if movement else None,
                class_code=str(class_code) if class_code else None,
                metric_name=str(row.get("metric_name") or default_metric),
                worksheet=worksheet,
                source_file=source_file,
            )
        )
    return out


_PERIOD_HOUR = {"AM": 8, "NOON": 12, "MD": 12, "PM": 17}


def _timestamp_from_period(period: Any, base: datetime | None = None) -> datetime | None:
    key = str(period or "").strip().upper()
    if not key:
        return None
    hour = _PERIOD_HOUR.get(key)
    if hour is None:
        return None
    day = base.date() if isinstance(base, datetime) else datetime.today().date()
    return datetime.combine(day, datetime.min.time()).replace(hour=hour)


def _summary_defaults(parsed: ParsedDeliverable) -> tuple[str | None, str | None]:
    summary = parsed.parse_summary or {}
    worksheet = summary.get("worksheet") or summary.get("sheet")
    if worksheet is not None:
        worksheet = str(worksheet).strip() or None
    source_file = summary.get("source_file") or summary.get("filename")
    if source_file is not None:
        source_file = str(source_file).strip() or None
    return worksheet, source_file


def _from_parse_rows(parsed: ParsedDeliverable) -> list[CountObservation]:
    summary = parsed.parse_summary or {}
    default_ws, source_file = _summary_defaults(parsed)
    default_ts = parsed.study_date if isinstance(parsed.study_date, datetime) else None
    if default_ts is None and summary.get("period"):
        default_ts = _timestamp_from_period(summary.get("period"))
    # Class PRN / class metrocount use class_counts → FHWA. Volume PRN must not get Auto.
    kind = str(summary.get("kind") or "").strip().lower()
    fmt = str(summary.get("format") or "").strip().lower()
    is_class_prn = kind == "class" or fmt.endswith("_class") or "class" in fmt
    if fmt == "xlsx_nyc_peds_masterlist":
        default_metric = "Pedestrian Count"
        default_class = "BT-PEDS"
    else:
        default_metric = "Class Count" if is_class_prn else "Volume Count"
        default_class = None
    rows = summary.get("rows") or []
    observations: list[CountObservation] = []
    for row in rows:
        if isinstance(row, dict):
            observations.extend(
                _expand_counts_row(
                    row,
                    default_metric=default_metric,
                    default_class=default_class,
                    default_worksheet=default_ws,
                    source_file=source_file,
                    default_timestamp=default_ts,
                )
            )
    return observations


def _from_manual_template(parsed: ParsedDeliverable) -> list[CountObservation]:
    summary = parsed.parse_summary or {}
    study = summary.get("study") or {}
    default_metric = study.get("default_metric") or "Volume Count"
    default_ws, source_file = _summary_defaults(parsed)
    observations: list[CountObservation] = []
    for row in summary.get("rows") or []:
        if not isinstance(row, dict):
            continue
        ts = _parse_ts(row.get("obs_timestamp"))
        val = _dec(row.get("value"))
        if ts is None or val is None:
            continue
        fhwa = row.get("fhwa_class_number")
        if fhwa is not None:
            try:
                fhwa = int(fhwa)
            except (TypeError, ValueError):
                fhwa = None
        observations.append(
            CountObservation(
                obs_timestamp=ts,
                value=val,
                movement_code=row.get("movement_code") or row.get("direction"),
                class_code=row.get("class_code") or "Auto",
                fhwa_class_number=fhwa,
                metric_name=str(row.get("metric_name") or default_metric),
                worksheet=_row_worksheet(row, default=default_ws),
                source_file=source_file,
            )
        )
    return observations


def _from_speed_rows(parsed: ParsedDeliverable) -> list[CountObservation]:
    default_ws, source_file = _summary_defaults(parsed)
    observations: list[CountObservation] = []
    for row in (parsed.parse_summary or {}).get("rows") or []:
        if not isinstance(row, dict):
            continue
        ts = _parse_ts(row.get("interval") or row.get("obs_timestamp"))
        speed = _dec(row.get("speed") or row.get("speed_mph") or row.get("value"))
        if ts is None or speed is None:
            continue
        observations.append(
            CountObservation(
                obs_timestamp=ts,
                value=speed,
                movement_code=row.get("movement") or row.get("lane"),
                class_code=row.get("class_code") or "Auto",
                metric_name="Speed Observation",
                worksheet=_row_worksheet(row, default=default_ws),
                source_file=source_file,
            )
        )
    return observations


_TRANSFORMERS: dict[str, TransformFn] = {
    "manual_template_csv": _from_manual_template,
    "bt_manual_csv": _from_parse_rows,
    "synchro_csv": _from_parse_rows,
    "metrocount_prn": _from_parse_rows,
    "prn_fixed_width_volume": _from_parse_rows,
    "prn_fixed_width_class": _from_parse_rows,
    "traffix_lisp": _from_parse_rows,
    "traffix_alt_rows": _from_parse_rows,
    "xlsx_alg_channel_volume": _from_parse_rows,
    "xlsx_alg_channel_class": _from_parse_rows,
    "xlsx_tmc_data_total": _from_parse_rows,
    "xlsx_synchro": _from_parse_rows,
    "xlsx_totals": _from_parse_rows,
    "xlsx_class": _from_parse_rows,
    "xlsx_nyc_peds_masterlist": _from_parse_rows,
    "xlsx_speed": _from_speed_rows,
    "generic_csv": _from_parse_rows,
    "generic_text_lines": _from_parse_rows,
}


def transform_parsed_deliverable(parsed: ParsedDeliverable) -> list[CountObservation]:
    fmt = str((parsed.parse_summary or {}).get("format") or "").strip()
    fn = _TRANSFORMERS.get(fmt, _from_parse_rows)
    return fn(parsed)
