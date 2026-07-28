from __future__ import annotations

from datetime import date, time
from pathlib import Path

import pytest

from app.count_data.lookups import entry_exit_from_movement, interval_payload
from app.ingest.extractors.adapters.cod_gap_study import CodGapStudyAdapter
from app.ingest.pipeline import get_pipeline
from app.ingest.readers import RawWorkbook, TableSheet

DRONE_SAMPLE = Path(
    r"\\192.168.0.2\Software Engineering\Sample Files\Sample Deliverable Files"
    r"\Contracts\NYC\CoD\Drone\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx"
)
GAP_SAMPLE_CANDIDATES = [
    Path(
        r"C:\Users\nds-25217\Documents\Sample Deliverable Files\Contracts\NYC\CoD"
        r"\Gap Study\Gap Study\E Belt Line Road & S Northlake Rd-011.xls"
    ),
    Path(
        r"\\192.168.0.2\Software Engineering\Sample Files\Sample Deliverable Files"
        r"\Contracts\NYC\CoD\Gap Study\Gap Study\E Belt Line Road & S Northlake Rd-011.xls"
    ),
]


def _gap_sample() -> Path | None:
    for path in GAP_SAMPLE_CANDIDATES:
        if path.exists():
            return path
    return None


def _direction_gap_sheet(name: str, *, safe_gap: float = 27.0) -> TableSheet:
    """Minimal CoD direction gap-bin tab (TIME + gap-size second bins)."""
    rows = [
        ["GAP STUDY"],
        ["LOCATION#:", f"Belt Line & Northlake - {name}"],
        ["DATE:", date(2026, 2, 25)],
        ["DIRECTION:", name],
        ["Safe Gap Time:", f"{safe_gap} seconds"],
        ["Gap Size (In Seconds)"],
        ["TIME", "1-5", "6-8", "27-28", ">29"],
        [time(7, 0), 2, 1, 0, 3],
        [time(7, 5), 1, 0, 1, 2],
        ["Summary of Gap"],
    ]
    return TableSheet(name=name, headers=[], rows=[], preamble_rows=rows, raw_rows=[])


def test_cod_gap_study_synthetic_skips_combined_and_parses_bins() -> None:
    adapter = CodGapStudyAdapter()
    workbook = RawWorkbook(
        sheets=[
            _direction_gap_sheet("EB"),
            _direction_gap_sheet("WB", safe_gap=27.0),
            TableSheet(
                name="Combined",
                headers=[],
                rows=[],
                preamble_rows=[
                    ["GAP STUDY"],
                    ["DATE:", date(2026, 2, 25)],
                    ["Safe Gap Time:", "27 seconds"],
                    ["TIME", "1-5", "6-8", "27-28", ">29"],
                    [time(7, 0), 99, 99, 99, 99],
                ],
                raw_rows=[],
            ),
            TableSheet(
                name="Input",
                headers=[],
                rows=[],
                preamble_rows=[["should be skipped when direction bins exist"]],
                raw_rows=[],
            ),
        ],
        source_kind="excel",
        filename="E Belt Line Road & S Northlake Rd-011.xls",
    )

    assert adapter.matches(workbook) >= 0.95
    dataset = adapter.extract(workbook, project_hint="26-000011")

    assert dataset.row_count > 0
    assert dataset.metadata.extras.get("safe_gap_time_seconds") == 27.0
    assert dataset.metadata.extras.get("source_mode") == "direction_gap_bins"
    assert dataset.metadata.station_id == "011"
    assert dataset.metadata.interval_min == 5
    assert {o.worksheet for o in dataset.observations} == {"EB", "WB"}
    assert "Combined" not in {o.worksheet for o in dataset.observations}
    assert any("Combined" in w for w in dataset.warnings)
    assert all(o.metric == "Gap Bin Count" for o in dataset.observations)
    assert {"1-5", "27-28", ">29"} <= {o.vehicle_class for o in dataset.observations if o.vehicle_class}

    sample = next(o for o in dataset.observations if o.worksheet == "EB" and o.vehicle_class == "1-5")
    assert sample.dimensions.get("gap_bin_seconds") == "1-5"
    assert sample.dimensions.get("safe_gap_time_seconds") == 27.0
    assert float(sample.value) == 2.0

    same_ts = [o for o in dataset.observations if o.obs_timestamp == sample.obs_timestamp and o.worksheet == "EB"]
    payload = interval_payload(worksheet="EB", observations=same_ts)
    assert payload is not None
    assert "gap_bins" in payload
    assert "safe_gap_time_seconds" in payload


def test_cod_gap_study_normalize_bin_labels() -> None:
    assert CodGapStudyAdapter._normalize_gap_bin_label("1-5") == "1-5"
    assert CodGapStudyAdapter._normalize_gap_bin_label("> 29") == ">29"
    assert CodGapStudyAdapter._normalize_gap_bin_label("Totals") is None
    assert CodGapStudyAdapter._normalize_gap_bin_label("Average # of Gaps") is None


def test_cod_gap_study_paste_form_fallback() -> None:
    """When direction bins are absent, parse paste-form NL/NT movement grids."""
    adapter = CodGapStudyAdapter()
    paste = TableSheet(
        name="Input",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["DATE:", date(2026, 2, 25)],
            ["City:", "Dallas"],
            ["North / South:", "Belt Line"],
            ["East / West:", "Northlake"],
            ["PASTE RAW DATA BELOW"],
            ["TIME", "NL", "NT", "NR", "SL", "ST", "SR"],
            ["Geometry notes"],
            [time(7, 0), 1.5, 2.0, 0, 0.5, 0, 0],
            [time(7, 5), 0, 1.0, 0, 0, 0, 0],
        ],
        raw_rows=[],
    )
    workbook = RawWorkbook(
        sheets=[paste],
        source_kind="excel",
        filename="gap-study-paste.xls",
    )
    assert adapter.matches(workbook) >= 0.92
    dataset = adapter.extract(workbook, project_hint="26-000099")
    assert dataset.metadata.extras.get("source_mode") == "paste_movements"
    assert dataset.metadata.city == "Dallas"
    assert dataset.metadata.location_on == "Belt Line & Northlake"
    assert all(o.metric == "Gap Seconds" for o in dataset.observations)
    assert {"NL", "NT", "SL"} <= {o.movement for o in dataset.observations if o.movement}
    assert any(float(o.value) == 1.5 and o.movement == "NL" for o in dataset.observations)


def test_cod_gap_study_matches_filename_hint_without_layout() -> None:
    adapter = CodGapStudyAdapter()
    workbook = RawWorkbook(
        sheets=[
            TableSheet(
                name="Notes",
                headers=[],
                rows=[],
                preamble_rows=[["Gap Study notes only — no TIME bins"]],
                raw_rows=[],
            )
        ],
        source_kind="excel",
        filename="site-gap-study.xls",
    )
    assert adapter.matches(workbook) == 0.75


def test_cod_gap_study_raises_when_no_observations() -> None:
    adapter = CodGapStudyAdapter()
    workbook = RawWorkbook(
        sheets=[
            TableSheet(
                name="EB",
                headers=[],
                rows=[],
                preamble_rows=[["GAP STUDY"], ["no usable bins"]],
                raw_rows=[],
            )
        ],
        source_kind="excel",
        filename="empty-gap.xls",
    )
    with pytest.raises(ValueError, match="no observations"):
        adapter.extract(workbook)


def test_cod_gap_study_excel_serial_date_helper() -> None:
    assert CodGapStudyAdapter._excel_serial_to_date(46078) == date(2026, 2, 25)
    assert CodGapStudyAdapter._excel_serial_to_date("not-a-serial") is None
    assert CodGapStudyAdapter._excel_serial_to_date(100) is None


def test_cod_drone_trip_gen_extracts_approaches_and_locations() -> None:
    if not DRONE_SAMPLE.exists():
        pytest.skip(f"missing sample file: {DRONE_SAMPLE}")

    pipeline = get_pipeline(reload=True)
    workbook = pipeline.read(DRONE_SAMPLE.name, DRONE_SAMPLE.read_bytes())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "cod_drone_trip_gen"
    assert detected["deliv_type_name"] == "Drone"

    dataset, _, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "cod_drone_trip_gen"
    assert dataset.row_count > 0
    assert dataset.metadata.station_id == "053"
    assert {"NB", "SB", "EB", "WB"} & {obs.movement for obs in dataset.observations}
    assert {"IN", "OUT"} & {obs.direction for obs in dataset.observations}
    assert any(obs.segment == "001" for obs in dataset.observations)

    sample = next(obs for obs in dataset.observations if obs.movement == "EB" and obs.direction == "IN")
    entry, exit_, movement = entry_exit_from_movement(sample.movement)
    assert movement == "EB"
    assert entry == "W"
    assert exit_ == "E"


def test_cod_gap_study_parses_direction_bins_skips_combined() -> None:
    sample = _gap_sample()
    if sample is None:
        pytest.skip("missing CoD gap study sample file")

    pipeline = get_pipeline(reload=True)
    workbook = pipeline.read(sample.name, sample.read_bytes())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "cod_gap_study"
    assert detected["deliv_type_name"] == "Gap Studies"

    dataset, confidence, extractor_id = pipeline.extract(workbook)
    assert extractor_id == "cod_gap_study"
    assert confidence >= 0.9
    assert dataset.row_count > 0
    assert dataset.metadata.deliverable_type == "Gap Studies"
    assert dataset.metadata.extras.get("safe_gap_time_seconds") == 27.0
    assert dataset.metadata.extras.get("source_mode") == "direction_gap_bins"
    assert dataset.metadata.station_id == "011"
    assert dataset.metadata.study_date is not None
    assert dataset.metadata.interval_min == 5

    worksheets = {obs.worksheet for obs in dataset.observations}
    assert worksheets == {"EB", "WB"}
    assert "Combined" not in worksheets
    assert all(obs.metric == "Gap Bin Count" for obs in dataset.observations)
    assert {"EB", "WB"} <= {obs.movement for obs in dataset.observations}
    assert {"1-5", "27-28", ">29"} <= {obs.vehicle_class for obs in dataset.observations if obs.vehicle_class}

    sample_obs = next(obs for obs in dataset.observations if obs.worksheet == "EB" and obs.vehicle_class == "1-5")
    assert sample_obs.dimensions.get("gap_bin_seconds") == "1-5"
    assert sample_obs.dimensions.get("safe_gap_time_seconds") == 27.0

    # Interval payload carries gap seconds (no dedicated DB column).
    same_ts = [o for o in dataset.observations if o.obs_timestamp == sample_obs.obs_timestamp and o.worksheet == "EB"]
    payload = interval_payload(worksheet="EB", observations=same_ts)
    assert payload is not None
    assert '"safe_gap_time_seconds": 27.0' in payload or '"safe_gap_time_seconds": 27' in payload
    assert "gap_bin_seconds" in payload
    assert "1-5" in payload
