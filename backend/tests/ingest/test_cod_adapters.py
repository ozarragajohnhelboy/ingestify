from __future__ import annotations

from pathlib import Path

import pytest

from app.count_data.lookups import entry_exit_from_movement, interval_payload
from app.ingest.pipeline import get_pipeline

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
