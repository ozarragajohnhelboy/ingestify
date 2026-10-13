"""Resolve shared raw dims and map observations to deliverable fact columns."""

from __future__ import annotations

import json
import re
import uuid
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import json_dumps_db
from app.models.db import DimLoc, DimVehicleType
from app.services.job_trans_store import ensure_project
from app.services.vehicle_type_seed import ensure_vehicle_types_ready
from app.text_chars import is_ascii_movement_or_direction, is_pure_ascii

if TYPE_CHECKING:
    from app.ingest.model.canonical import Observation


def ensure_deliv_proj_id(
    db: Session,
    project_ref: str | None,
    *,
    created_by: str | None = None,
) -> uuid.UUID | None:
    """Resolve or create shared dim_proj (same table as raw uploads)."""
    project = ensure_project(db, project_ref, created_by=created_by)
    return project.proj_id if project else None


def normalize_location_index(value: str | None) -> str | None:
    from app.bt.bt_parse import parse_location_index

    normalized = parse_location_index(value) or str(value or "").strip()
    return normalized or None


def location_index_lookup_values(value: str | None) -> list[str]:
    """Return normalized and raw variants for dim_loc matching (053, 53, etc.)."""
    normalized = normalize_location_index(value)
    values: list[str] = []
    seen: set[str] = set()

    def add(candidate: str | None) -> None:
        text = str(candidate or "").strip()
        if not text:
            return
        key = text.lower()
        if key in seen:
            return
        seen.add(key)
        values.append(text)

    add(normalized)
    add(value)
    if normalized and normalized.isdigit():
        try:
            add(str(int(normalized)))
        except ValueError:
            pass
    return values


def resolve_deliv_location_index(
    *,
    ui_location_index: str | None = None,
    station_id: str | None = None,
    intersection_int_id: str | None = None,
    node_id: str | None = None,
    segment_id: str | None = None,
    location_on: str | None = None,
) -> str | None:
    """Prefer explicit upload Location ID; otherwise infer from parsed study metadata."""
    ui = normalize_location_index(ui_location_index)
    if ui:
        return ui
    parsed = location_index_from_study_fields(
        station_id=station_id,
        intersection_int_id=intersection_int_id,
        node_id=node_id,
        segment_id=segment_id,
        location_on=location_on,
    )
    return normalize_location_index(parsed) or (str(parsed).strip() if parsed else None) or None


def ensure_deliv_loc_id(
    db: Session,
    *,
    proj_id: uuid.UUID | None,
    location_index: str | None,
    city: str | None = None,
    payload: dict[str, Any] | None = None,
) -> uuid.UUID | None:
    """Resolve or create shared dim_loc under dim_proj."""
    index = normalize_location_index(location_index) or ""
    if not proj_id or not index:
        return None

    from app.services.job_trans_store import _acquire_trj_dim_loc_lock

    _acquire_trj_dim_loc_lock(db, proj_id=proj_id, location_index=index)

    existing: DimLoc | None = None
    for candidate in location_index_lookup_values(index):
        existing = db.scalars(
            select(DimLoc)
            .where(DimLoc.proj_id == proj_id)
            .where(func.lower(DimLoc.loc_index) == candidate.lower())
            .order_by(DimLoc.created_at.asc())
            .limit(1)
        ).first()
        if existing:
            break

    merged_payload = dict(payload or {})
    merged_payload["location_index"] = index

    if existing:
        if city and not existing.loc_city:
            existing.loc_city = city
        if not str(existing.loc_index or "").strip():
            existing.loc_index = index
        current = dict(existing.payload or {})
        for key, val in merged_payload.items():
            if val is None:
                continue
            if key not in current or not str(current.get(key) or "").strip():
                current[key] = val
        existing.payload = current or None
        db.flush()
        return existing.loc_id

    row = DimLoc(
        proj_id=proj_id,
        loc_index=index,
        loc_city=str(city).strip() or None if city else None,
        payload=merged_payload or None,
    )
    db.add(row)
    db.flush()
    return row.loc_id


def location_index_from_study_fields(
    *,
    station_id: str | None = None,
    intersection_int_id: str | None = None,
    node_id: str | None = None,
    segment_id: str | None = None,
    location_on: str | None = None,
) -> str | None:
    for candidate in (station_id, intersection_int_id, node_id, segment_id, location_on):
        text = str(candidate or "").strip()
        if text:
            return text
    return None


_APPROACH_TO_THROUGH = {
    "NB": "NT",
    "SB": "ST",
    "EB": "ET",
    "WB": "WT",
}

_FLOW_TOKENS = frozenset({"IN", "OUT"})
_SKIP_MOVEMENT_HEADER_TOKENS = frozenset(
    {
        "TOTAL",
        "TOTALS",
        "SUM",
        "ALL",
        "DATE",
        "TIME",
        "INTERVAL",
        "NOTES",
        "NOTE",
        "CLASS",
        "COUNT",
        "VOLUME",
        "SPEED",
        "LANE",
        "VALUE",
    }
)
_AGGREGATE_MOVEMENT_TOKENS = frozenset(
    {
        "TOTAL",
        "TOTALS",
        "SUM",
        "ALL",
        "GRAND TOTAL",
        "DAILY TOTAL",
        "DAILY TOTALS",
    }
)


def is_aggregate_movement_label(value: str | None) -> bool:
    """True for TOTAL / SUM / ALL rollup labels that must not be plotted to the DB."""
    text = str(value or "").strip().upper()
    if not text:
        return False
    if text in _AGGREGATE_MOVEMENT_TOKENS:
        return True
    if "TOTAL" in text:
        return True
    return False


def should_skip_observation_for_plot(obs: "Observation") -> bool:
    """Skip rollup rows (TOTAL columns, etc.) so they are never written to facts."""
    for raw in (obs.movement, obs.direction):
        if is_aggregate_movement_label(raw):
            return True
    return False


def _flow_token_from_text(value: str | None) -> str | None:
    text = str(value or "").strip().upper()
    if not text:
        return None
    if text in _FLOW_TOKENS:
        return text
    from app.ingest.extractors.adapters.cod_form_utils import flow_from_header

    return flow_from_header(text)


def obs_flow_token(obs: "Observation") -> str | None:
    """Return IN/OUT when present on movement or direction (CoD trip-gen flow)."""
    for raw in (obs.direction, obs.movement):
        flow = _flow_token_from_text(raw)
        if flow:
            return flow
    return None


def _entry_exit_lookup(normalized: str) -> tuple[str | None, str | None]:
    """Map a single TMC/approach token to entry/exit names (no composite handling)."""
    from app.services.job_trans_store import TMC_MOVEMENT_TO_ENTRY_EXIT, apply_csv_entry_exit_for_row

    lookup_movement = _APPROACH_TO_THROUGH.get(normalized, normalized)
    if len(normalized) == 3 and normalized[0] in "NSEW" and normalized[2] in "LTRU":
        compact = f"{normalized[0]}{normalized[2]}"
        if compact in TMC_MOVEMENT_TO_ENTRY_EXIT:
            lookup_movement = compact

    entry_name, exit_name, _movement = apply_csv_entry_exit_for_row({"movement": lookup_movement})
    if entry_name is None and exit_name is None and lookup_movement != normalized:
        entry_name, exit_name, _movement = apply_csv_entry_exit_for_row({"movement": normalized})
    if (not entry_name or not exit_name) and normalized:
        from app.bt.bt_movement_columns import parse_manual_count_movement

        parsed = parse_manual_count_movement(normalized) or {}
        if parsed.get("kind") == "peds":
            entry_name = parsed.get("entry_name")
            exit_name = parsed.get("exit_name")
    return entry_name, exit_name


def movement_token_from_text(value: str | None) -> str | None:
    """Normalize NB / Northbound / NBL / E2L2 labels to a movement token."""
    text = str(value or "").strip()
    if not text or not is_ascii_movement_or_direction(text):
        return None
    upper = text.upper()
    # Composites like "EB IN" — return the approach token only.
    if " " in upper:
        first = upper.split()[0]
        if first not in _FLOW_TOKENS:
            nested = movement_token_from_text(first)
            if nested:
                return nested
    entry_name, exit_name = _entry_exit_lookup(upper)
    if entry_name and exit_name:
        return upper
    from app.ingest.extractors.adapters.cod_form_utils import approach_from_direction_label

    approach = approach_from_direction_label(text)
    if approach:
        entry_name, exit_name = _entry_exit_lookup(approach)
        if entry_name and exit_name:
            return approach
    for part in re.split(r"[\s_/\-]+", upper):
        if not part or part in _SKIP_MOVEMENT_HEADER_TOKENS or part in _FLOW_TOKENS:
            continue
        entry_name, exit_name = _entry_exit_lookup(part)
        if entry_name and exit_name:
            return part
        part_approach = approach_from_direction_label(part)
        if part_approach:
            entry_name, exit_name = _entry_exit_lookup(part_approach)
            if entry_name and exit_name:
                return part_approach
    return None


def header_movement_token(header: str | None) -> str | None:
    """Return a movement code when a worksheet column header is NB, NL, Northbound, etc."""
    text = str(header or "").strip()
    if not text:
        return None
    upper = text.upper()
    if upper in _SKIP_MOVEMENT_HEADER_TOKENS:
        return None
    return movement_token_from_text(text)


def obs_approach_token(obs: "Observation") -> str | None:
    """Return a parseable TMC/approach code from movement or direction."""
    for raw in (obs.movement, obs.direction):
        token = movement_token_from_text(raw)
        if token:
            return token
    return None


_LEG_LABEL_TO_CARDINAL = {
    "N": "N",
    "S": "S",
    "E": "E",
    "W": "W",
    "NORTH": "N",
    "SOUTH": "S",
    "EAST": "E",
    "WEST": "W",
    "NORTHBOUND": "N",
    "SOUTHBOUND": "S",
    "EASTBOUND": "E",
    "WESTBOUND": "W",
}


def leg_cardinal_token(value: str | None) -> str | None:
    """Normalize a leg/side label (West, w, WEST) to the compass letter stored in facts."""
    text = str(value or "").strip().upper()
    return _LEG_LABEL_TO_CARDINAL.get(text)


def resolve_fact_movement_fields(
    obs: "Observation",
) -> tuple[str | None, str | None, str | None]:
    """Resolve entry/exit plus the movement label written to tbl_deliv_object.

    When both an approach (NB/SB/EB/WB) and a flow token (IN/OUT) are present,
    persist the approach as movement only. Flow stays on the observation (and in
    interval payload) for drone / trip-generation layouts. Non-TMC labels (IN/OUT
    alone, CH_*, …) are still stored so analytics can plot them.

    Origin-Destination rows flagged with ``exact_od_legs`` keep entry/exit/movement
    exactly as extracted from the sheet (including nulls) — never invent legs from
    a crossing direction or synthesize movement from a single side.
    """
    dims = obs.dimensions or {}
    if dims.get("channel_movement_only"):
        movement = str(obs.movement or "").strip().upper() or None
        return None, None, movement
    if dims.get("exact_od_legs"):
        movement = str(obs.movement or "").strip().upper() or None
        if not movement:
            movement = movement_token_from_text(obs.direction)
        return (
            leg_cardinal_token(obs.entry_name),
            leg_cardinal_token(obs.exit_name),
            movement,
        )

    entry_name, exit_name, movement = _movement_fields_from_codes(obs)
    explicit_entry = leg_cardinal_token(obs.entry_name)
    explicit_exit = leg_cardinal_token(obs.exit_name)
    if not (explicit_entry or explicit_exit):
        return entry_name, exit_name, movement
    resolved_entry = explicit_entry or entry_name
    resolved_exit = explicit_exit or exit_name
    if not movement and resolved_entry and resolved_exit:
        movement = f"{resolved_entry}-{resolved_exit}"
    return resolved_entry, resolved_exit, movement


def _movement_fields_from_codes(
    obs: "Observation",
) -> tuple[str | None, str | None, str | None]:
    approach = obs_approach_token(obs)
    flow = obs_flow_token(obs)
    if approach and flow:
        entry_name, exit_name = _entry_exit_lookup(approach)
        return entry_name, exit_name, approach
    if approach:
        entry_name, exit_name = _entry_exit_lookup(approach)
        return entry_name, exit_name, approach

    raw_movement = str(obs.movement or "").strip().upper() or None
    raw_direction = str(obs.direction or "").strip().upper() or None
    if flow:
        return None, None, flow
    for raw in (raw_movement, raw_direction):
        if not raw:
            continue
        entry_name, exit_name = _entry_exit_lookup(raw)
        if entry_name and exit_name:
            return entry_name, exit_name, raw
        return None, None, raw
    return None, None, None


def resolve_obs_movement(obs: "Observation") -> str | None:
    """Pick the movement label that should be stored / validated for an observation."""
    approach = obs_approach_token(obs)
    flow = obs_flow_token(obs)
    if approach and flow:
        return f"{approach} {flow}"
    if approach:
        return approach
    if flow:
        return flow

    raw_movement = str(obs.movement or "").strip().upper() or None
    raw_direction = str(obs.direction or "").strip().upper() or None
    for raw in (raw_movement, raw_direction):
        if raw:
            return raw
    return None


def sync_obs_movement(obs: "Observation") -> None:
    """Normalize movement for downstream validation without dropping flow direction."""
    if obs.movement and not is_ascii_movement_or_direction(str(obs.movement)):
        obs.movement = None
    if obs.direction and not is_ascii_movement_or_direction(str(obs.direction)):
        obs.direction = None
    resolved = resolve_obs_movement(obs)
    if not resolved:
        return
    flow = obs_flow_token(obs)
    obs.movement = resolved
    if flow and not _flow_token_from_text(obs.direction):
        obs.direction = flow


def entry_exit_from_movement(movement: str | None) -> tuple[str | None, str | None, str | None]:
    normalized = str(movement or "").strip().upper() or None
    if not normalized:
        return None, None, None

    parts = normalized.split()
    lookup = parts[0] if len(parts) >= 2 and parts[-1] in _FLOW_TOKENS else normalized
    approach = movement_token_from_text(lookup) or lookup
    entry_name, exit_name = _entry_exit_lookup(approach)
    if entry_name and exit_name:
        return entry_name, exit_name, normalized
    if lookup != normalized:
        entry_name, exit_name = _entry_exit_lookup(lookup)
        if entry_name and exit_name:
            return entry_name, exit_name, normalized
    return None, None, normalized


def is_parseable_deliverable_movement(movement: str | None) -> bool:
    """True when movement is blank or maps to both entry_name and exit_name."""
    normalized = str(movement or "").strip().upper()
    if not normalized:
        return True
    if normalized in _FLOW_TOKENS:
        return False
    entry_name, exit_name, _movement = entry_exit_from_movement(normalized)
    return bool(entry_name and exit_name)


def movement_validation_error(movement: str | None) -> str | None:
    """Return a soft warning when movement has no entry/exit mapping (still stored)."""
    normalized = str(movement or "").strip().upper()
    if not normalized:
        return None
    if normalized in _FLOW_TOKENS:
        return None
    if is_parseable_deliverable_movement(normalized):
        return None
    if re.match(r"^CH_\d+$", normalized):
        return None
    if re.match(r"^SW\d+$", normalized):
        return None
    return (
        f"movement '{normalized}' has no entry/exit mapping "
        "(will store movement as-is; expected values like NB, NT, NBL, NL, NEB, E2L2, …)"
    )


_FHWA_CLASS_RE = re.compile(r"^(?:fhwa|class|cls|c|f|type|bin)?[\s_\-#]*([0-9]{1,2})$")


def fhwa_class_number_from_text(value: str | None) -> int | None:
    """Map class labels like 'CLASS 1', 'Class 15', 'F1', 'Bin 5', '7' -> FHWA number.

    Traffic classification deliverables label the FHWA 1-15 vehicle scheme in many
    ways; normalize any of them to the FHWA number so they resolve to dim_vehicle_type.
    NYS regular class workbooks include Class 14 and Class 15.
    """
    text = str(value or "").strip().lower()
    if not text:
        return None
    match = _FHWA_CLASS_RE.match(text)
    if not match:
        return None
    number = int(match.group(1))
    return number if 1 <= number <= 15 else None


def _type_tokens(obs: Observation) -> list[str]:
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    tokens: list[str] = []
    fhwa_number = obs.fhwa_class_number
    if obs.vehicle_class:
        raw = str(obs.vehicle_class).strip()
        if raw:
            tokens.append(raw)
            alias = vehicle_type_code_from_label(raw)
            if alias and alias.upper() not in {t.upper() for t in tokens}:
                tokens.append(alias)
        if fhwa_number is None:
            fhwa_number = fhwa_class_number_from_text(raw)
    if fhwa_number is not None:
        tokens.append(f"FHWA{int(fhwa_number)}")
    return [token for token in tokens if token]


class VehicleTypeResolver:
    """Resolve vehicle types from shared dim_vehicle_type."""

    def __init__(self, db: Session, *, auto_register: bool = False) -> None:
        self._db = db
        self._auto_register = auto_register
        ensure_vehicle_types_ready(db.connection())
        self._by_token: dict[str, uuid.UUID] = {}
        rows = db.scalars(select(DimVehicleType).where(DimVehicleType.is_active.is_(True))).all()
        for row in rows:
            self._cache_row(row)

    def _cache_row(self, row: DimVehicleType) -> None:
        self._by_token[str(row.type_code).upper()] = row.vehicle_type_id
        if row.manual_count_folder:
            self._by_token[str(row.manual_count_folder).upper()] = row.vehicle_type_id
        for legacy in row.legacy_codes or []:
            self._by_token[str(legacy).upper()] = row.vehicle_type_id

    def _cache_vehicle_type_id(self, token: str, vehicle_type_id: uuid.UUID) -> None:
        key = str(token or "").strip().upper()
        if key:
            self._by_token[key] = vehicle_type_id

    def resolve(self, tokens: list[str]) -> uuid.UUID | None:
        for token in tokens:
            key = str(token or "").strip().upper()
            if key and key in self._by_token:
                return self._by_token[key]

        if not self._auto_register:
            return None

        for token in tokens:
            label = str(token or "").strip()
            if not label:
                continue
            if fhwa_class_number_from_text(label) is not None:
                continue
            registered = self._register_class_label(label)
            if registered is not None:
                return registered
        return None

    def _register_class_label(self, label: str) -> uuid.UUID | None:
        from app.services.vehicle_type_constants import (
            is_fhwa_type_code,
            vehicle_type_code_from_label,
        )
        from app.services.vehicle_type_lookup import (
            normalize_bt_type_code,
            register_bt_csv_vehicle_type,
        )

        alias = vehicle_type_code_from_label(label)
        if alias:
            alias_key = alias.upper()
            if alias_key in self._by_token:
                return self._by_token[alias_key]

        # Keep E-Bike on BT-E-BIKES even when that seed row is not loaded yet.
        # Normalizing the raw label would store "EBIKE" as BT-EBIKE instead.
        type_code = alias if alias == "BT-E-BIKES" else normalize_bt_type_code(label)
        if not type_code or is_fhwa_type_code(type_code):
            return None

        folder = str(label).strip()[:32] or None
        stored_code, vehicle_type_id = register_bt_csv_vehicle_type(
            self._db.connection(),
            type_code=type_code,
            manual_count_folder=folder,
            legacy_tokens=[label],
            source_system="deliverable",
            category="motor_vehicle",
        )
        vid = uuid.UUID(vehicle_type_id)
        self._cache_vehicle_type_id(stored_code, vid)
        if folder:
            self._cache_vehicle_type_id(folder, vid)
        self._cache_vehicle_type_id(label, vid)
        return vid


# Back-compat alias for callers/tests still using the old name.
DelivVehicleTypeResolver = VehicleTypeResolver


def _is_gap_study_observation(obs: Observation) -> bool:
    """Gap studies store bin seconds in payload — never dim_vehicle_type."""
    metric = str(obs.metric or "").strip().lower()
    if metric in {"gap bin count", "gap seconds"}:
        return True
    dims = obs.dimensions or {}
    if dims.get("gap_bin_seconds") is not None:
        return True
    return False


def resolve_vehicle_type(
    db: Session,
    obs: Observation,
    *,
    filename: str,
    resolver: VehicleTypeResolver | None = None,
) -> uuid.UUID | None:
    del filename
    if _is_gap_study_observation(obs):
        return None
    # Average-daily speed weekday bins are counts by mph range, not a vehicle class.
    if (obs.dimensions or {}).get("omit_vehicle_type"):
        return None
    active = resolver or VehicleTypeResolver(db, auto_register=True)
    tokens = _type_tokens(obs)
    resolved = active.resolve(tokens)
    if resolved is not None:
        return resolved
    # Unlabeled volume / PRN volume rows stay without vehicle_type_id (raw MC volume parity).
    # Only speed-bin / ped counts without class tokens fall back to Auto when seeded.
    metric = str(obs.metric or "").lower()
    if (not tokens or not any(str(t).strip() for t in tokens)) and (
        "speed bin" in metric or metric == "pedestrian count"
    ):
        return active.resolve(["AUTO", "BT-AUTO", "Auto"])
    return None


def is_speed_metric(metric: str | None) -> bool:
    """True only for actual mph readings — not speed-bin vehicle counts.

    Deliverable SPD sheets emit ``Speed Bin Count`` (how many vehicles fell in
    5-15 mph, 15-20 mph, …). Those must land in ``count_value``, not ``speed``.
    """
    text = str(metric or "").strip().lower()
    if not text:
        return False
    if "bin" in text:
        return False
    return "speed" in text


def count_int(value: Decimal | float | int) -> int:
    try:
        return int(Decimal(str(value)))
    except Exception:
        return 0


def speed_float(value: Decimal | float | int) -> float | None:
    try:
        return float(Decimal(str(value)))
    except Exception:
        return None


def speed_bound_from_observation(obs: "Observation") -> float | None:
    """Bin upper bound stashed on a count row (``70 +`` → 75, ``0 - 14.9`` → 14.9)."""
    raw = (obs.dimensions or {}).get("speed_mph")
    if raw is None or raw == "":
        return None
    return speed_float(raw if isinstance(raw, (Decimal, float, int)) else Decimal(str(raw)))


def interval_payload(*, worksheet: str | None, observations: list[Observation]) -> str | None:
    from app.ingest.source_provenance import source_cells_for_observations

    payload: dict[str, Any] = {}
    if worksheet:
        payload["worksheet"] = worksheet
    lanes = sorted({str(obs.lane).strip() for obs in observations if obs.lane})
    if lanes:
        payload["lane"] = lanes[0] if len(lanes) == 1 else lanes
    segments = sorted({str(obs.segment).strip() for obs in observations if obs.segment})
    if segments:
        payload["segment"] = segments[0] if len(segments) == 1 else segments
    flows = sorted({flow for obs in observations if (flow := obs_flow_token(obs))})
    if flows:
        payload["flow"] = flows[0] if len(flows) == 1 else flows
    speed_bins = sorted(
        {
            str(obs.dimensions.get("speed_bin") or obs.lane).strip()
            for obs in observations
            if "bin" in str(obs.metric or "").lower()
            and str(obs.dimensions.get("speed_bin") or obs.lane or "").strip()
        }
    )
    if speed_bins:
        payload["speed_bin"] = speed_bins[0] if len(speed_bins) == 1 else speed_bins

    # Gap study: no dedicated gap-seconds column — keep bin labels + safe gap in payload.
    gap_bins: list[dict[str, Any]] = []
    safe_gap_values: list[float] = []
    for obs in observations:
        dims = obs.dimensions or {}
        bin_label = dims.get("gap_bin_seconds") or (
            str(obs.vehicle_class).strip() if obs.metric == "Gap Bin Count" and obs.vehicle_class else None
        )
        if bin_label:
            entry: dict[str, Any] = {"gap_bin_seconds": str(bin_label)}
            try:
                entry["count"] = float(obs.value)
            except Exception:
                entry["count"] = obs.value
            gap_bins.append(entry)
        raw_safe = dims.get("safe_gap_time_seconds")
        if raw_safe is not None:
            try:
                safe_gap_values.append(float(raw_safe))
            except (TypeError, ValueError):
                pass
    if gap_bins:
        payload["gap_bins"] = gap_bins
    if safe_gap_values:
        payload["safe_gap_time_seconds"] = safe_gap_values[0]

    source_cells = source_cells_for_observations(observations)
    if source_cells:
        payload["source_cells"] = source_cells

    return json_dumps_db(payload) if payload else None


def fact_fields_from_observation(
    db: Session,
    obs: Observation,
    *,
    filename: str,
    resolver: VehicleTypeResolver | None = None,
) -> dict[str, Any]:
    entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
    vehicle_type_id = resolve_vehicle_type(db, obs, filename=filename, resolver=resolver)
    if obs.value is None:
        return {
            "entry_name": entry_name,
            "exit_name": exit_name,
            "movement": movement,
            "vehicle_type_id": vehicle_type_id,
            "count_value": None,
            "speed": None,
        }
    value = obs.value if isinstance(obs.value, Decimal) else Decimal(str(obs.value))
    if is_speed_metric(obs.metric):
        # MPH Input Data is one row per vehicle, marked with vehicle_count 1.
        vehicle_count = (obs.dimensions or {}).get("vehicle_count")
        return {
            "entry_name": entry_name,
            "exit_name": exit_name,
            "movement": movement,
            "vehicle_type_id": vehicle_type_id,
            "count_value": count_int(vehicle_count) if vehicle_count is not None else None,
            "speed": speed_float(value),
        }
    return {
        "entry_name": entry_name,
        "exit_name": exit_name,
        "movement": movement,
        "vehicle_type_id": vehicle_type_id,
        "count_value": count_int(value),
        "speed": speed_bound_from_observation(obs),
    }
