"""Configuration-driven tabular extractor — one class covers many deliverable templates."""

from __future__ import annotations

import re
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from app.count_data.lookups import (
    fhwa_class_number_from_text,
    header_movement_token,
    is_aggregate_movement_label,
    movement_token_from_text,
    sync_obs_movement,
)
from app.ingest.numeric import is_present_obs_value, is_whole_count, parse_decimal
from app.ingest.extractors.config_schema import ColumnMap, ExtractorConfig
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.readers import RawWorkbook, TableSheet
from app.ingest.source_provenance import stamp_from_sheet_row
from app.services.project_identity import parse_project_code
from app.services.vehicle_type_constants import vehicle_type_code_from_worksheet

_SKIP_SHEET_NAMES = {"totals", "summary", "cover", "instructions", "readme", "lookups"}
_DATE_ALIASES = {"date", "study_date", "study date"}
_TIME_ALIASES = {"time", "clock", "start_time", "start time"}
_DIRECTION_ROW_RE = re.compile(r"direction\s*\d*\s*[-–—:]?\s*", re.I)
_EMBEDDED_LABEL_VALUE_RE = re.compile(
    r"^\s*(?P<label>[a-z][a-z0-9 _]*?)\s*[:]\s*(?P<value>.+?)\s*$",
    re.I,
)


def _norm(h: str) -> str:
    return str(h or "").strip().lower().rstrip(":")


def _compact_header(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", _norm(text))


def _prefix_matches(header_key: str, prefix: str) -> bool:
    """True when a wide header is the prefix, including ``e-bike`` vs ``ebike``."""
    if header_key == prefix or header_key.startswith(f"{prefix}_") or header_key.startswith(prefix):
        return True
    compact_prefix = _compact_header(prefix)
    compact_header = _compact_header(header_key)
    if len(compact_prefix) < 3 or not compact_header:
        return False
    return compact_header == compact_prefix or compact_header.startswith(compact_prefix)


def _channel_movement_from_lane(lane: Any) -> str | None:
    """Map a Channel cell (1, 2, …) to the fact movement CH_1, CH_2, …"""
    text = str(lane if lane is not None else "").strip()
    if text.endswith(".0"):
        text = text[:-2]
    if not text.isdigit():
        return None
    number = int(text)
    if number < 1:
        return None
    return f"CH_{number}"


def _apply_channel_movement(obs: Observation, *, lane_header: str | None) -> None:
    """Keep NYS channel volume on the fact row.

    Date/Time/Channel/Volume stores the count on ``lane`` only. tbl_deliv_object
    has no lane column, and volume views drop facts with a blank movement, so the
    reflected total no longer matches the uploaded Volume column.
    """
    if obs.movement or _norm(lane_header or "") != "channel":
        return
    movement = _channel_movement_from_lane(obs.lane)
    if movement:
        obs.movement = movement


def _find_col(headers: list[str], aliases: list[str]) -> str | None:
    lookup = {_norm(h): h for h in headers}
    for alias in aliases:
        key = _norm(alias)
        if key in lookup:
            return lookup[key]
    # substring soft match
    for alias in aliases:
        a = _norm(alias)
        for h in headers:
            if a and a in _norm(h):
                return h
    return None


def _parse_ts(raw: Any) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw.replace(tzinfo=None) if raw.tzinfo else raw
    if isinstance(raw, date):
        return datetime.combine(raw, time.min)
    if isinstance(raw, time):
        return datetime.combine(date.today(), raw)
    text = str(raw).strip()
    if not text:
        return None
    for fmt in (
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%Y %H:%M",
        "%m/%d/%Y",
        "%Y-%m-%d",
    ):
        try:
            return datetime.strptime(text[:19], fmt) if len(fmt) <= 19 else datetime.strptime(text, fmt)
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None


def _parse_time_only(raw: Any) -> time | None:
    if isinstance(raw, time):
        return raw
    if isinstance(raw, datetime):
        return raw.time()
    text = str(raw or "").strip()
    if not text:
        return None
    for fmt in ("%H:%M:%S", "%H:%M", "%I:%M %p", "%I:%M:%S %p"):
        try:
            return datetime.strptime(text, fmt).time()
        except ValueError:
            continue
    # Synchro exports clock times as HMM/HHMM (715 → 07:15, 1630 → 16:30).
    compact = text[:-2] if text.endswith(".0") else text
    if compact.isdigit() and 3 <= len(compact) <= 4:
        padded = compact.zfill(4)
        hour = int(padded[:2])
        minute = int(padded[2:])
        if hour <= 23 and minute <= 59:
            return time(hour, minute)
    return None


def _study_date_from_preamble(sheet: TableSheet) -> date | None:
    """Read study date from label/value rows above the detected header row."""
    for row in sheet.preamble_rows or []:
        cells = [row[i] if i < len(row) else None for i in range(len(row))]
        for idx, cell in enumerate(cells):
            label = _norm(str(cell or ""))
            if label not in _DATE_ALIASES:
                embedded = _EMBEDDED_LABEL_VALUE_RE.match(str(cell or ""))
                if embedded and _norm(embedded.group("label")) in _DATE_ALIASES:
                    parsed = _parse_ts(embedded.group("value"))
                    if parsed is not None:
                        return parsed.date()
                continue
            for value in cells[idx + 1 :]:
                parsed = _parse_ts(value)
                if parsed is not None:
                    return parsed.date()
    return None


def _preamble_label_value(sheet: TableSheet, *labels: str) -> str | None:
    targets = {_norm(label).rstrip(":") for label in labels}
    for row in sheet.preamble_rows or []:
        if not row:
            continue
        head = _norm(str(row[0] or "")).rstrip(":")
        if head not in targets:
            embedded = _EMBEDDED_LABEL_VALUE_RE.match(str(row[0] or ""))
            if embedded and _norm(embedded.group("label")).rstrip(":") in targets:
                return str(embedded.group("value")).strip() or None
            continue
        for cell in row[1:]:
            text = str(cell or "").strip()
            if text:
                return text
    return None


def _vehicle_class_from_preamble(sheet: TableSheet) -> str | None:
    """NYCDOT Volume / ATR sheets put FHWA class in the preamble, not a data column."""
    raw = _preamble_label_value(
        sheet,
        "fhwa code",
        "fhwa_code",
        "fhwa class",
        "vehicle class",
        "vehicle_class",
        "class code",
    )
    if not raw:
        return None
    text = str(raw).strip()
    if text.isdigit():
        return f"FHWA{int(text)}"
    number = fhwa_class_number_from_text(text)
    if number is not None:
        return f"FHWA{number}"
    upper = text.upper().replace(" ", "")
    if upper.startswith("FHWA") and upper[4:].isdigit():
        return f"FHWA{int(upper[4:])}"
    return text


def _direction_from_preamble(sheet: TableSheet) -> str | None:
    """Preamble Direction (NB/SB/…) for ATR volume sheets with Date/Time/Count only."""
    raw = _preamble_label_value(sheet, "direction", "dir", "approach")
    if not raw:
        return None
    return movement_token_from_text(raw) or str(raw).strip().upper() or None


_PLACE_CLASS_SUFFIX_RE = re.compile(r"\s+in\s+(?:facility|street)(?:_\d+)?\s*$", re.I)


def _normalize_vehicle_class_token(raw: Any) -> str | None:
    text = str(raw or "").strip()
    if not text:
        return None
    # On-street columns are "Bike in Facility" / "E-Bike in Street". The class
    # is the mode; the place is not a separate vehicle type.
    text = _PLACE_CLASS_SUFFIX_RE.sub("", text).strip()
    if not text:
        return None
    if text.isdigit():
        return f"FHWA{int(text)}"
    number = fhwa_class_number_from_text(text)
    if number is not None:
        return f"FHWA{number}"
    return text


def _direction_anchors(headers: list[str], cells: list[Any]) -> list[tuple[int, str | None]]:
    """Column indexes whose preamble cell is a direction-group label (Direction 1 - NB)."""
    anchors: list[tuple[int, str | None]] = []
    for idx, header in enumerate(headers):
        if not str(header or "").strip() or idx >= len(cells):
            continue
        text = str(cells[idx] or "").strip()
        if not text:
            continue
        token = movement_token_from_text(text)
        # "Direction 2" names a group but declares no compass movement.
        if _DIRECTION_ROW_RE.search(text):
            anchors.append((idx, token if token in {"NB", "SB", "EB", "WB"} else None))
            continue
        if token in {"NB", "SB", "EB", "WB"}:
            anchors.append((idx, token))
    return anchors


def _mapping_from_direction_anchors(
    headers: list[str], anchors: list[tuple[int, str | None]]
) -> tuple[dict[str, str], bool]:
    """Spread each direction label across its group.

    Merged ``Direction 1 - NB`` / ``Direction 2 - SB`` cells keep the label only in
    the first column. When the gaps between those labels are equal, that gap is
    the group width. A trailing column such as Pedestrian/Jogger or Sidewalk
    falls outside both groups and must not inherit the sheet Direction.
    ``Direction 2`` with no compass token leaves that group movement-less.
    """
    if not anchors:
        return {}, False
    if len(anchors) == 1:
        idx, token = anchors[0]
        header = headers[idx] if idx < len(headers) else ""
        if token and header:
            return {header: token}, False
        return {}, True

    gaps = [anchors[i + 1][0] - anchors[i][0] for i in range(len(anchors) - 1)]
    equal_groups = len(set(gaps)) == 1 and gaps[0] >= 1
    has_blank_group = any(token is None for _, token in anchors)
    mapping: dict[str, str] = {}
    for i, (idx, token) in enumerate(anchors):
        if not token:
            continue
        if equal_groups:
            width = gaps[0]
        elif i < len(gaps):
            width = gaps[i]
        else:
            width = 1
        for col in range(idx, min(idx + width, len(headers))):
            header = headers[col]
            if header:
                mapping[header] = token
    return mapping, equal_groups or has_blank_group


def _wide_header_directions(sheet: TableSheet) -> tuple[dict[str, str], bool]:
    """Return (header → movement, lock_unmapped).

    ``lock_unmapped`` is true when equal direction groups define the count
    columns. Headers outside those groups stay movement-less.
    """
    headers = list(sheet.headers or [])
    if not headers or not sheet.preamble_rows:
        return {}, False

    best_anchors: list[tuple[int, str]] = []
    for row in reversed(sheet.preamble_rows[-6:]):
        cells = list(row or [])
        if not cells:
            continue
        anchors = _direction_anchors(headers, cells)
        if len(anchors) > len(best_anchors):
            best_anchors = anchors
    return _mapping_from_direction_anchors(headers, best_anchors)


def _direction_by_header_from_preamble(sheet: TableSheet) -> dict[str, str]:
    """Map wide count headers to EB/WB/NB/SB using the direction row above headers."""
    mapping, _lock_unmapped = _wide_header_directions(sheet)
    return mapping


def _resolve_row_timestamp(
    row: dict[str, str],
    *,
    date_col: str | None,
    time_col: str | None,
    study_date: date | None,
) -> datetime | None:
    if not date_col:
        return None
    if time_col and time_col != date_col:
        combined = _combine_date_time(row.get(date_col, ""), row.get(time_col, ""))
        if combined is not None:
            return combined

    raw = row.get(date_col, "")
    parsed = _parse_ts(raw)
    if parsed is not None:
        if parsed.time() != time.min:
            return parsed
        if time_col and time_col != date_col:
            time_part = _parse_time_only(row.get(time_col, ""))
            if time_part is not None:
                return datetime.combine(parsed.date(), time_part)
        if study_date is not None:
            return datetime.combine(study_date, parsed.time())
        return parsed

    time_only = _parse_time_only(raw)
    if time_only is not None:
        # Time-only templates (e.g. Dutchess Final Class) often omit a study date
        # in the preamble — fall back to today so zero-filled rows still ingest.
        day = study_date or date.today()
        return datetime.combine(day, time_only)
    return None


def _combine_date_time(date_raw: Any, time_raw: Any) -> datetime | None:
    date_part = _parse_ts(str(date_raw if date_raw is not None else ""))
    if date_part is None:
        return None
    time_part = _parse_time_only(str(time_raw if time_raw is not None else ""))
    if time_part is None:
        # date column already includes time, or time missing
        return date_part
    return datetime.combine(date_part.date(), time_part)


def _dec(raw: Any) -> Decimal | None:
    return parse_decimal(raw)


def _sheet_usable(name: str) -> bool:
    return _norm(name) not in _SKIP_SHEET_NAMES


def _is_mph_sheet_name(name: str) -> bool:
    text = _norm(name)
    return text == "mph" or text.startswith("mph")


def _workbook_has_mph_input(workbook: RawWorkbook) -> bool:
    """Delegate to NDS ADT helper — MPH Input Data means skip derived sheets."""
    try:
        from app.ingest.extractors.adapters.nds_adt_speed import workbook_has_mph_input

        return bool(workbook_has_mph_input(workbook))
    except Exception:
        return False


_MONTH_DAY_RE = re.compile(r"(\d{1,2})[.\-/](\d{1,2})")
_YEAR_PREFIX_RE = re.compile(r"\b(\d{2})-\d{5,6}\b")


def _date_from_sheet_name(name: str, *, hint_text: str) -> date | None:
    md = _MONTH_DAY_RE.search(name)
    if not md:
        return None
    yr = _YEAR_PREFIX_RE.search(hint_text)
    year = 2000 + int(yr.group(1)) if yr else datetime.now().year
    try:
        return date(year, int(md.group(1)), int(md.group(2)))
    except ValueError:
        return None


class ConfigDrivenExtractor:
    def __init__(self, config: ExtractorConfig) -> None:
        self.config = config
        self.id = config.id
        self.deliverable_type = config.deliverable_type
        self.priority = config.priority

    def matches(self, workbook: RawWorkbook) -> float:
        headers = workbook.header_set()
        structure_score = 0.0
        if self.id == "nds_tmc":
            # Peds/Bikes "Special" contracts can contain only NDS crosswalk
            # matrices (NORTH LEG + EB/WB, etc.). They have no NL/NT/NR
            # headers, so the normal nds_tmc config cannot discover them even
            # though this extractor already knows how to parse the layout.
            from app.ingest.extractors.adapters.nds_crosswalk import (
                sheet_has_nds_crosswalk_layout,
            )

            if any(sheet_has_nds_crosswalk_layout(sheet) for sheet in workbook.sheets):
                structure_score = 0.75
        if not headers:
            return structure_score
        # Exact header match only — substring forbids broke configs like atr_volume
        # (forbidden "channel" incorrectly zeroed out channel_a / channel_b).
        for forbidden in self.config.forbidden_headers:
            if _norm(forbidden) in headers:
                return structure_score
        required = self.config.required_headers
        if required and not self._headers_satisfied(required, headers):
            return structure_score
        score = 0.4 if required else 0.2
        any_of = self.config.any_of_headers
        movement_hits = 0
        if any_of:
            movement_hits = sum(1 for h in any_of if self._header_present(h, headers))
            if movement_hits == 0:
                return structure_score
            score += 0.45 * (movement_hits / len(any_of))
        has_wide_movements = False
        # Prefer workbooks that resolve timestamp + value (or wide columns) on a usable sheet
        for sheet in workbook.sheets:
            if not _sheet_usable(sheet.name):
                continue
            if self.config.time_wide:
                if any(_parse_time_only(h) for h in sheet.headers):
                    score += 0.2
                    break
                continue
            date_col, time_col, val_col = self._resolve_core(sheet)
            has_ts = bool(date_col)
            wide_cols = self._resolve_wide_columns(sheet.headers, self.config.columns)
            if wide_cols:
                has_wide_movements = True
            if has_ts and (val_col or wide_cols):
                score += 0.2
                break
            del time_col
        if self.id == "nds_tmc" and movement_hits >= 4 and has_wide_movements:
            score = max(score, 0.65)
        return max(structure_score, min(score, 1.0))

    @staticmethod
    def _header_present(needle: str, headers: set[str]) -> bool:
        key = _norm(needle)
        if not key:
            return False
        if key in headers:
            return True
        # Short tokens (tt, nb, …) must match exactly to avoid "tt" ⊆ "time"
        if len(key) <= 2:
            return False
        # Allow required token to appear inside a longer header ("class 1" ⊆ "class 1 count")
        return any(key in h for h in headers if h)

    def _headers_satisfied(self, required: list[str], headers: set[str]) -> bool:
        return all(self._header_present(h, headers) for h in required)

    def _resolve_timestamp_cols(self, sheet: TableSheet) -> tuple[str | None, str | None]:
        """Return (date_or_datetime_col, optional_time_col)."""
        aliases = list(self.config.columns.obs_timestamp or [])
        date_aliases = [a for a in aliases if _norm(a) in _DATE_ALIASES] or list(_DATE_ALIASES)
        time_aliases = [a for a in aliases if _norm(a) in _TIME_ALIASES] or list(_TIME_ALIASES)
        date_col = _find_col(sheet.headers, date_aliases)
        time_col = _find_col(sheet.headers, time_aliases)
        if date_col and time_col and date_col != time_col:
            return date_col, time_col
        if time_col and not date_col:
            return time_col, None
        if date_col:
            return date_col, time_col if time_col and time_col != date_col else None

        combined_aliases = [a for a in aliases if _norm(a) not in _DATE_ALIASES | _TIME_ALIASES]
        combined = _find_col(sheet.headers, combined_aliases) if combined_aliases else None
        if combined:
            return combined, None
        single = _find_col(sheet.headers, aliases)
        return single, None

    def _resolve_core(self, sheet: TableSheet) -> tuple[str | None, str | None, str | None]:
        cols = self.config.columns
        date_col, time_col = self._resolve_timestamp_cols(sheet)
        val = _find_col(sheet.headers, cols.value)
        return date_col, time_col, val

    def extract(self, workbook: RawWorkbook, *, project_hint: str | None = None) -> CanonicalDataset:
        if not workbook.sheets:
            raise ValueError("Workbook has no sheets")

        source_file = Path(workbook.filename).name
        cols = self.config.columns
        meta = StudyMetadata(deliverable_type=self.deliverable_type, source_file=source_file)
        observations: list[Observation] = []
        warnings: list[str] = []
        sheets_used: list[str] = []

        mph_only = _workbook_has_mph_input(workbook)
        workbook_sheets = [sheet.name for sheet in workbook.sheets if _sheet_usable(sheet.name)]
        if mph_only:
            workbook_sheets = [name for name in workbook_sheets if _is_mph_sheet_name(name)]
            warnings.append(
                "MPH Input Data present: skipping non-MPH worksheets (derived SPD/VOL/CLS aggregates)"
            )

        for sheet in workbook.sheets:
            if not _sheet_usable(sheet.name):
                continue
            if mph_only and not _is_mph_sheet_name(sheet.name):
                continue
            from app.ingest.extractors.adapters.ht_percent import (
                extract_ht_percent_sheet,
                sheet_has_groups_printed,
            )
            from app.ingest.extractors.adapters.nds_crosswalk import (
                extract_nds_crosswalk_sheet,
                sheet_has_nds_crosswalk_layout,
            )

            if self.id == "nds_tmc" and sheet_has_groups_printed(sheet):
                sheet_obs, sheet_warnings = extract_ht_percent_sheet(
                    sheet,
                    meta=meta,
                    source_file=source_file,
                    project_hint=project_hint,
                )
                if sheet_obs:
                    sheets_used.append(sheet.name)
                    observations.extend(sheet_obs)
                warnings.extend(sheet_warnings)
                continue

            # NDS ALG workbooks mix NL/NT TMC tabs with NORTH LEG ped/crosswalk tabs.
            # Crosswalk sheets must win over the generic TMC path: a TIME + TOTAL row
            # otherwise yields one movement-less fact per interval.
            if self.id == "nds_tmc" and sheet_has_nds_crosswalk_layout(sheet):
                sheet_obs, sheet_warnings = extract_nds_crosswalk_sheet(
                    sheet,
                    meta=meta,
                    source_file=source_file,
                    project_hint=project_hint,
                )
            else:
                sheet_obs, sheet_warnings = self._extract_sheet(
                    sheet,
                    cols=cols,
                    meta=meta,
                    project_hint=project_hint,
                    source_file=source_file,
                )
                if self.id == "nds_tmc" and not sheet_obs:
                    sheet_obs, crosswalk_warnings = extract_nds_crosswalk_sheet(
                        sheet,
                        meta=meta,
                        source_file=source_file,
                        project_hint=project_hint,
                    )
                    sheet_warnings = list(sheet_warnings) + list(crosswalk_warnings)
            if sheet_obs:
                sheets_used.append(sheet.name)
                observations.extend(sheet_obs)
            warnings.extend(sheet_warnings)

        if not observations:
            raise ValueError(f"Extractor {self.id}: no observations produced")

        if len(sheets_used) == 1:
            meta.worksheet = sheets_used[0]
        meta.extras["worksheets"] = sheets_used
        # NDS class tabs: persist only sheets that produced 0/integer counts.
        # Null template tabs (and Peak Summary / HT%) are not saved.
        meta.extras["workbook_sheets"] = sheets_used if self.id == "nds_tmc" else workbook_sheets
        if mph_only:
            meta.extras["source_mode"] = "mph_input"
        if self.id == "synchro_tmc" and meta.interval_min is None:
            blob = " ".join(
                str(cell or "")
                for sheet in workbook.sheets
                for row in (sheet.preamble_rows or [])
                for cell in row
            ).lower()
            if "60 minute" in blob or "hourly" in blob:
                meta.interval_min = 60
            elif "15 minute" in blob:
                meta.interval_min = 15

        return CanonicalDataset(
            metadata=meta,
            observations=observations,
            source_format=workbook.source_kind,
            extractor_id=self.id,
            warnings=warnings,
        )

    def _extract_sheet(
        self,
        sheet: TableSheet,
        *,
        cols: ColumnMap,
        meta: StudyMetadata,
        project_hint: str | None,
        source_file: str,
    ) -> tuple[list[Observation], list[str]]:
        if self.config.time_wide:
            return self._extract_time_wide_sheet(
                sheet, cols=cols, meta=meta, project_hint=project_hint, source_file=source_file
            )
        date_col, time_col, val_col = self._resolve_core(sheet)
        if not date_col:
            return [], []

        sheet_study_date = _study_date_from_preamble(sheet)
        if sheet_study_date and meta.study_date is None:
            meta.study_date = datetime.combine(sheet_study_date, time.min)

        metric_col = _find_col(sheet.headers, cols.metric)
        movement_col = _find_col(sheet.headers, cols.movement)
        direction_col = _find_col(sheet.headers, cols.direction)
        class_col = _find_col(sheet.headers, cols.vehicle_class)
        lane_col = _find_col(sheet.headers, cols.lane)
        segment_col = _find_col(sheet.headers, cols.segment)
        speed_col = _find_col(sheet.headers, ["speed", "speed_mph", "speed (mph)"])
        notes_col = _find_col(sheet.headers, ["notes", "note", "comment"])
        wide_cols = self._resolve_wide_columns(sheet.headers, cols)
        # Class workbooks are wide movement grids or crosswalk matrices.
        # A lone Total/Peds column (HT%, peak rollups) is not a count tab.
        if self.id == "nds_tmc" and not wide_cols:
            return [], []
        direction_by_header, lock_unmapped_directions = _wide_header_directions(sheet)
        intid_col = (
            _find_col(sheet.headers, cols.intersection_int_id) if self.id == "synchro_tmc" else None
        )

        # Fill metadata from the first sheet that yields usable sample values
        if meta.project_id is None and sheet.rows:
            self._fill_metadata(meta, sheet, cols, project_hint)

        observations: list[Observation] = []
        warnings: list[str] = []
        worksheet = sheet.name
        sheet_vehicle_class = (
            _vehicle_class_from_preamble(sheet)
            or vehicle_type_code_from_worksheet(worksheet)
        )
        sheet_direction = _direction_from_preamble(sheet)

        for row_index, row in enumerate(sheet.rows):
            if notes_col:
                note = str(row.get(notes_col) or "").strip().upper()
                if note.startswith("EXAMPLE"):
                    continue
            ts = _resolve_row_timestamp(
                row,
                date_col=date_col,
                time_col=time_col,
                study_date=sheet_study_date or (meta.study_date.date() if meta.study_date else None),
            )
            if ts is None:
                continue
            if meta.study_date is None:
                meta.study_date = ts

            if wide_cols:
                for header, dim_value in wide_cols:
                    if is_aggregate_movement_label(dim_value) or is_aggregate_movement_label(header):
                        continue
                    value = _dec(row.get(header))
                    keep = is_whole_count(value) if self.id == "nds_tmc" else is_present_obs_value(value)
                    if not keep:
                        continue
                    obs = Observation(
                        obs_timestamp=ts,
                        metric=self.config.default_metric,
                        value=value,
                        worksheet=worksheet,
                        source_file=source_file,
                    )
                    if cols.wide_column_as == "movement":
                        obs.movement = dim_value
                    elif cols.wide_column_as == "vehicle_class":
                        obs.vehicle_class = dim_value
                    elif cols.wide_column_as == "direction":
                        obs.direction = dim_value
                        token = movement_token_from_text(dim_value)
                        if token:
                            obs.movement = token
                    elif cols.wide_column_as == "lane":
                        obs.lane = dim_value
                    if not obs.vehicle_class and sheet_vehicle_class:
                        obs.vehicle_class = sheet_vehicle_class
                    if intid_col:
                        intid = str(row.get(intid_col) or "").strip()
                        if intid:
                            obs.dimensions = {"intid": intid}
                    # Carry direction/lane from dedicated columns when wide expands another dim
                    if direction_col and not obs.direction:
                        obs.direction = row.get(direction_col) or None
                    if lane_col and not obs.lane:
                        obs.lane = row.get(lane_col) or None
                    header_direction = direction_by_header.get(header)
                    if header_direction:
                        if not obs.movement:
                            obs.movement = header_direction
                        if not obs.direction:
                            obs.direction = header_direction
                    elif sheet_direction and not lock_unmapped_directions:
                        # Columns outside an explicit direction group (Pedestrian/Jogger
                        # on NYCDOT off-street bikes) stay null instead of copying
                        # the preamble Direction.
                        if not obs.movement:
                            obs.movement = sheet_direction
                        if not obs.direction:
                            obs.direction = sheet_direction
                    if obs.vehicle_class:
                        obs.vehicle_class = _normalize_vehicle_class_token(obs.vehicle_class)
                        obs.fhwa_class_number = fhwa_class_number_from_text(obs.vehicle_class)
                    _apply_channel_movement(obs, lane_header=lane_col)
                    if is_aggregate_movement_label(obs.movement) or is_aggregate_movement_label(obs.direction):
                        continue
                    sync_obs_movement(obs)
                    stamp_from_sheet_row(obs, sheet, row_index, source_column=header)
                    observations.append(obs)
                continue

            if not val_col:
                warnings.append(f"Sheet '{worksheet}': no value column resolved")
                break
            value = _dec(row.get(val_col))
            metric = (row.get(metric_col) if metric_col else None) or self.config.default_metric
            if value is None and speed_col:
                value = _dec(row.get(speed_col))
                metric = "Speed Observation"
            if not is_present_obs_value(value):
                continue
            vehicle_class = _normalize_vehicle_class_token(row.get(class_col) if class_col else None)
            if not vehicle_class and sheet_vehicle_class:
                vehicle_class = sheet_vehicle_class
            movement = movement_token_from_text(row.get(movement_col) if movement_col else None)
            if not movement and direction_col:
                movement = movement_token_from_text(row.get(direction_col))
            if not movement and sheet_direction:
                movement = sheet_direction
            direction = (row.get(direction_col) or None) if direction_col else None
            if not direction and sheet_direction:
                direction = sheet_direction
            fhwa_number = fhwa_class_number_from_text(vehicle_class) if vehicle_class else None
            obs = Observation(
                obs_timestamp=ts,
                metric=str(metric),
                value=value,
                movement=movement,
                direction=direction,
                vehicle_class=vehicle_class,
                fhwa_class_number=fhwa_number,
                lane=(row.get(lane_col) or None) if lane_col else None,
                segment=(row.get(segment_col) or None) if segment_col else None,
                worksheet=worksheet,
                source_file=source_file,
            )
            _apply_channel_movement(obs, lane_header=lane_col)
            sync_obs_movement(obs)
            if is_aggregate_movement_label(obs.movement) or is_aggregate_movement_label(obs.direction):
                continue
            value_column = val_col or movement_col or direction_col
            stamp_from_sheet_row(obs, sheet, row_index, source_column=value_column)
            observations.append(obs)

        return observations, warnings

    def _extract_time_wide_sheet(
        self,
        sheet: TableSheet,
        *,
        cols: ColumnMap,
        meta: StudyMetadata,
        project_hint: str | None,
        source_file: str,
    ) -> tuple[list[Observation], list[str]]:
        time_cols = [(h, t) for h in sheet.headers if (t := _parse_time_only(h))]
        if not time_cols:
            return [], []
        study_date = _study_date_from_preamble(sheet) or _date_from_sheet_name(
            sheet.name, hint_text=f"{project_hint or ''} {source_file}"
        )
        if study_date is None:
            return [], [f"Sheet '{sheet.name}': time-wide columns found but no resolvable date"]
        if meta.study_date is None:
            meta.study_date = datetime.combine(study_date, time.min)
        segment_col = _find_col(sheet.headers, cols.segment)
        if meta.project_id is None and sheet.rows:
            self._fill_metadata(meta, sheet, cols, project_hint)

        observations: list[Observation] = []
        sheet_vehicle_class = (
            _vehicle_class_from_preamble(sheet)
            or vehicle_type_code_from_worksheet(sheet.name)
        )
        sheet_direction = _direction_from_preamble(sheet)
        for row_index, row in enumerate(sheet.rows):
            segment = (row.get(segment_col) or "").strip() if segment_col else None
            for header, t in time_cols:
                value = _dec(row.get(header))
                if not is_present_obs_value(value):
                    continue
                obs = Observation(
                    obs_timestamp=datetime.combine(study_date, t),
                    metric=self.config.default_metric,
                    value=value,
                    segment=segment or None,
                    vehicle_class=sheet_vehicle_class,
                    fhwa_class_number=fhwa_class_number_from_text(sheet_vehicle_class),
                    movement=sheet_direction,
                    direction=sheet_direction,
                    worksheet=sheet.name,
                    source_file=source_file,
                )
                stamp_from_sheet_row(obs, sheet, row_index, source_column=header)
                observations.append(obs)
        return observations, []

    def _resolve_wide_columns(self, headers: list[str], cols: ColumnMap) -> list[tuple[str, str]]:
        wanted = {_norm(c) for c in (cols.wide_value_columns or [])}
        prefixes = [_norm(p) for p in (cols.wide_value_prefixes or []) if str(p or "").strip()]
        if not wanted and not prefixes:
            return []
        out: list[tuple[str, str]] = []
        seen: set[str] = set()
        for h in headers:
            key = _norm(h)
            if not key or key in seen:
                continue
            matched = key in wanted
            if not matched and prefixes:
                matched = any(_prefix_matches(key, p) for p in prefixes)
            if not matched:
                continue
            seen.add(key)
            # Label uses base token (IN_3 -> IN) when prefixed duplicates exist.
            label = h.strip().upper()
            for p in prefixes:
                if key == p or key.startswith(f"{p}_"):
                    label = p.upper()
                    break
            if is_aggregate_movement_label(label) or is_aggregate_movement_label(h):
                continue
            out.append((h, label))
        if cols.wide_column_as or wanted or prefixes:
            for h in headers:
                key = _norm(h)
                if not key or key in seen:
                    continue
                token = header_movement_token(h)
                if not token:
                    continue
                seen.add(key)
                out.append((h, token))
        return out

    def _fill_metadata(
        self,
        meta: StudyMetadata,
        sheet: TableSheet,
        cols: ColumnMap,
        project_hint: str | None,
    ) -> None:
        sample = sheet.rows[0] if sheet.rows else {}
        def pick(aliases: list[str]) -> str | None:
            col = _find_col(sheet.headers, aliases)
            if not col:
                return None
            val = str(sample.get(col) or "").strip()
            return val or None

        meta.project_id = parse_project_code(
            _preamble_label_value(sheet, "project id", "project_id")
            or pick(cols.project_id)
            or project_hint
        )
        meta.station_id = (
            _preamble_label_value(sheet, "location id", "location_id", "segment id", "segment_id")
            or pick(cols.station_id)
        )
        meta.segment_id = _preamble_label_value(sheet, "segment id", "segment_id") or meta.segment_id
        meta.intersection_int_id = pick(cols.intersection_int_id)
        meta.location_on = (
            _preamble_label_value(
                sheet,
                "location1 (on)",
                "location (on)",
                "location_on",
                "location",
            )
            or pick(cols.location_on)
        )
        meta.location_from = _preamble_label_value(sheet, "location2 (from)", "location from") or meta.location_from
        meta.location_to = _preamble_label_value(sheet, "location3 (to)", "location to") or meta.location_to
        interval_raw = (
            _preamble_label_value(sheet, "interval (min)", "interval_min", "interval_minutes")
            or pick(cols.interval_min)
        )
        dtype = pick(cols.deliverable_type)
        if dtype:
            meta.deliverable_type = dtype
        if interval_raw:
            try:
                meta.interval_min = int(float(interval_raw))
            except ValueError:
                pass
