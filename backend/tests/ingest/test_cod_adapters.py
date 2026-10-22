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


def test_safe_gap_computation_is_not_a_gap_study() -> None:
    from app.ingest.extractors.adapters.cod_gap_study import is_safe_gap_computation_workbook

    adapter = CodGapStudyAdapter()
    workbook = RawWorkbook(
        sheets=[
            TableSheet(
                name="Worksheet 1",
                headers=[],
                rows=[],
                preamble_rows=[
                    ["SCHOOL CROSSING GUARD ASSESSMENT WORKSHEET"],
                    ["GAP STUDY notes in the instructions"],
                    ["Safe Gap Time:", "27 seconds"],
                ],
                raw_rows=[],
            )
        ],
        source_kind="excel",
        filename="Safe Gap Time Computation - 011.xlsx",
    )
    assert is_safe_gap_computation_workbook(workbook) is True
    assert adapter.matches(workbook) == 0.0
    detected = get_pipeline().detect(workbook)
    assert detected["ok"] is False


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


def test_cod_gap_study_skips_input_star_when_direction_mode() -> None:
    adapter = CodGapStudyAdapter()
    workbook = RawWorkbook(
        sheets=[
            _direction_gap_sheet("EB"),
            TableSheet(
                name="Input - Extra",
                headers=[],
                rows=[],
                preamble_rows=[
                    ["GAP STUDY"],
                    ["DATE:", date(2026, 2, 25)],
                    ["TIME", "1-5", "6-8", "27-28", ">29"],
                    [time(7, 0), 9, 9, 9, 9],
                ],
                raw_rows=[],
            ),
        ],
        source_kind="excel",
        filename="gap-input-star-011.xls",
    )
    dataset = adapter.extract(workbook)
    assert {o.worksheet for o in dataset.observations} == {"EB"}


def test_cod_gap_study_empty_workbook_header_matrix() -> None:
    adapter = CodGapStudyAdapter()
    assert adapter._header_matrix(RawWorkbook(sheets=[], source_kind="excel", filename="x.xls")) == []


def test_cod_gap_study_location_on_from_ns_only() -> None:
    adapter = CodGapStudyAdapter()
    sheet = TableSheet(
        name="EB",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["North / South:", "Belt Line Road"],
            ["LOCATION#:", "42"],
            ["DATE:", date(2026, 2, 25)],
            ["Safe Gap Time:", "27 seconds"],
            ["TIME", "1-5", "6-8", "27-28", ">29"],
            [time(7, 0), 1, 0, 0, 2],
        ],
        raw_rows=[],
    )
    workbook = RawWorkbook(sheets=[sheet], source_kind="excel", filename="site-042.xls")
    dataset = adapter.extract(workbook, project_hint="26-000042")
    assert dataset.metadata.location_on == "Belt Line Road"
    assert dataset.metadata.station_id == "042"


def test_cod_gap_study_numeric_location_hash_station_id() -> None:
    adapter = CodGapStudyAdapter()
    sheet = TableSheet(
        name="NB",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["LOCATION#:", "007"],
            ["DATE:", date(2026, 3, 1)],
            ["Safe Gap Time:", "20 seconds"],
            ["TIME", "1-5", "6-8", "9-11", ">29"],
            [time(8, 0), 1, 1, 1, 1],
        ],
        raw_rows=[],
    )
    workbook = RawWorkbook(sheets=[sheet], source_kind="excel", filename="no-index-in-name.xls")
    dataset = adapter.extract(workbook)
    assert dataset.metadata.station_id == "007"


def test_cod_gap_study_safe_gap_valueerror_path(monkeypatch) -> None:
    assert CodGapStudyAdapter._safe_gap_seconds_from_matrix([["Safe Gap Time:", "n/a"]]) is None
    assert CodGapStudyAdapter._safe_gap_seconds_from_matrix([["Safe Gap Time:", "12 seconds"]]) == 12.0

    real_float = float

    def _float_flaky(value):
        text = str(value)
        if text == "99":
            raise ValueError("forced")
        return real_float(value)

    monkeypatch.setattr(
        "app.ingest.extractors.adapters.cod_gap_study.float",
        _float_flaky,
        raising=False,
    )
    # First candidate raises, second succeeds
    assert CodGapStudyAdapter._safe_gap_seconds_from_matrix(
        [["Safe Gap Time:", "99", "15 seconds"]]
    ) == 15.0


def test_cod_gap_study_direction_layout_skips_empty_preamble_rows() -> None:
    adapter = CodGapStudyAdapter()
    sheet = TableSheet(
        name="EB",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            [],
            [None, None],
            ["DATE:", date(2026, 2, 25)],
            ["TIME", "1-5", "6-8", "27-28", ">29"],
            [time(7, 0), 1, 0, 0, 1],
        ],
        raw_rows=[],
    )
    layout = adapter._direction_gap_layout(sheet)
    assert layout is not None
    assert layout["header_idx"] >= 3

    adapter = CodGapStudyAdapter()
    sheet = TableSheet(
        name="EB",
        headers=[],
        rows=[],
        preamble_rows=[["DIRECTION ONLY"], ["TIME", "1-5", "6-8", "9-11"], [time(7, 0), 1, 2, 3]],
        raw_rows=[],
    )
    assert adapter._direction_gap_layout(sheet) is None


def test_cod_gap_study_sets_safe_gap_on_meta_during_direction_extract() -> None:
    adapter = CodGapStudyAdapter()
    sheet = _direction_gap_sheet("EB", safe_gap=19.0)
    layout = adapter._direction_gap_layout(sheet)
    assert layout is not None
    from app.ingest.model.canonical import StudyMetadata

    meta = StudyMetadata(
        deliverable_type="Gap Studies",
        source_file="x.xls",
        study_date=__import__("datetime").datetime(2026, 2, 25),
    )
    obs = adapter._extract_direction_gap_sheet(sheet, layout=layout, meta=meta, source_file="x.xls")
    assert obs
    assert meta.extras.get("safe_gap_time_seconds") == 19.0


def test_cod_gap_study_paste_fallback_skips_combined() -> None:
    adapter = CodGapStudyAdapter()
    paste = TableSheet(
        name="Input",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["DATE:", date(2026, 2, 25)],
            ["PASTE RAW DATA BELOW"],
            ["TIME", "NL", "NT", "NR", "SL", "ST", "SR"],
            [time(7, 0), 1.0, 2.0, 0, 0.5, 0, 0],
        ],
        raw_rows=[],
    )
    combined = TableSheet(
        name="Combined",
        headers=[],
        rows=[],
        preamble_rows=[
            ["PASTE RAW DATA BELOW"],
            ["TIME", "NL", "NT", "NR", "SL", "ST", "SR"],
            [time(7, 0), 99, 99, 99, 99, 99, 99],
        ],
        raw_rows=[],
    )
    workbook = RawWorkbook(
        sheets=[combined, paste],
        source_kind="excel",
        filename="gap-paste-combined.xls",
    )
    dataset = adapter.extract(workbook)
    assert {o.worksheet for o in dataset.observations} == {"Input"}
    assert all(float(o.value) != 99 for o in dataset.observations)


def test_cod_gap_study_excel_serial_date_from_matrix() -> None:
    matrix = [
        ["GAP STUDY"],
        ["DATE:", 46078],
        ["TIME", "1-5", "6-8", "27-28"],
    ]
    assert CodGapStudyAdapter._excel_serial_date_from_matrix(matrix) == date(2026, 2, 25)

    # Fallback scan of any cell when no DATE: label
    matrix2 = [["meta"], [46078]]
    assert CodGapStudyAdapter._excel_serial_date_from_matrix(matrix2) == date(2026, 2, 25)
    assert CodGapStudyAdapter._excel_serial_date_from_matrix([["no dates"]]) is None


def test_cod_gap_study_paste_layout_no_movement_cols() -> None:
    adapter = CodGapStudyAdapter()
    paste = TableSheet(
        name="Input",
        headers=[],
        rows=[],
        preamble_rows=[
            ["PASTE RAW DATA BELOW"],
            ["TIME", "FOO", "BAR", "BAZ"],  # not vehicle movements
            [time(7, 0), 1, 2, 3],
        ],
        raw_rows=[],
    )
    assert adapter._movement_layout(paste) is None
    workbook = RawWorkbook(sheets=[paste], source_kind="excel", filename="gap-bad-paste.xls")
    with pytest.raises(ValueError, match="no observations"):
        adapter.extract(workbook)


def test_cod_gap_study_direction_sheet_missing_study_date_returns_empty(monkeypatch) -> None:
    adapter = CodGapStudyAdapter()
    sheet = TableSheet(
        name="EB",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["Safe Gap Time:", "27 seconds"],
            ["TIME", "1-5", "6-8", "27-28", ">29"],
            ["07:00", 2, 1, 0, 3],
        ],
        raw_rows=[],
    )
    layout = adapter._direction_gap_layout(sheet)
    assert layout is not None
    monkeypatch.setattr(
        "app.ingest.extractors.adapters.cod_gap_study.study_date_from_matrix",
        lambda _matrix: None,
    )
    from app.ingest.model.canonical import StudyMetadata

    meta = StudyMetadata(deliverable_type="Gap Studies", source_file="x.xls")
    assert adapter._extract_direction_gap_sheet(sheet, layout=layout, meta=meta, source_file="x.xls") == []


def test_cod_gap_study_skips_short_rows_empty_cells_and_absent_values() -> None:
    adapter = CodGapStudyAdapter()
    sheet = TableSheet(
        name="WB",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["DATE:", date(2026, 2, 25)],
            ["Safe Gap Time:", "15 seconds"],
            ["TIME", "1-5", "6-8", "27-28", ">29"],
            [],  # empty row
            [None, None, None],  # blank cells
            ["not-a-time", 1, 2, 3, 4],  # unparseable timestamp
            [time(7, 0), 1],  # short row — missing bin cols
            [time(7, 5), None, "", 0, 2],  # absent / empty values skipped
            [time(7, 10), 3, 0, 1, 4],
        ],
        raw_rows=[],
    )
    workbook = RawWorkbook(sheets=[sheet], source_kind="excel", filename="gap-short-011.xls")
    dataset = adapter.extract(workbook)
    assert dataset.row_count > 0
    # 0 is a present value; None/"" skipped
    assert any(float(o.value) == 0 and o.vehicle_class == "6-8" for o in dataset.observations)
    assert any(float(o.value) == 3 and o.vehicle_class == "1-5" for o in dataset.observations)


def test_cod_gap_study_paste_skips_bad_rows() -> None:
    adapter = CodGapStudyAdapter()
    paste = TableSheet(
        name="Input",
        headers=[],
        rows=[],
        preamble_rows=[
            ["GAP STUDY"],
            ["DATE:", date(2026, 2, 25)],
            ["PASTE RAW DATA BELOW"],
            ["TIME", "NL", "NT", "NR", "SL", "ST", "SR"],
            [],
            ["bad", 1, 2, 3, 4, 5, 6],
            [time(7, 0), 1.0],  # short
            [time(7, 5), None, 2.0, 0, 0, 0, 0],
            [time(7, 10), 3.0, 4.0, 0, 0, 0, 0],
        ],
        raw_rows=[],
    )
    workbook = RawWorkbook(sheets=[paste], source_kind="excel", filename="gap-paste-skip.xls")
    dataset = adapter.extract(workbook)
    assert dataset.metadata.extras.get("source_mode") == "paste_movements"
    assert any(float(o.value) == 3.0 and o.movement == "NL" for o in dataset.observations)
    assert any(float(o.value) == 4.0 and o.movement == "NT" for o in dataset.observations)


def test_cod_gap_study_paste_missing_study_date_returns_empty(monkeypatch) -> None:
    adapter = CodGapStudyAdapter()
    paste = TableSheet(
        name="Input",
        headers=[],
        rows=[],
        preamble_rows=[
            ["PASTE RAW DATA BELOW"],
            ["TIME", "NL", "NT", "NR", "SL", "ST", "SR"],
            ["07:00", 1.0, 2.0, 0, 0, 0, 0],
        ],
        raw_rows=[],
    )
    layout = adapter._movement_layout(paste)
    assert layout is not None
    monkeypatch.setattr(
        "app.ingest.extractors.adapters.cod_gap_study.study_date_from_matrix",
        lambda _matrix: None,
    )
    from app.ingest.model.canonical import StudyMetadata

    meta = StudyMetadata(deliverable_type="Gap Studies", source_file="x.xls")
    assert adapter._extract_paste_sheet(paste, layout=layout, meta=meta, source_file="x.xls") == []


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
