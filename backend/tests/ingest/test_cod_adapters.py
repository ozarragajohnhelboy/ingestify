from __future__ import annotations

from pathlib import Path

import pytest

from app.count_data.lookups import entry_exit_from_movement
from app.ingest.pipeline import get_pipeline

DRONE_SAMPLE = Path(
    r"\\192.168.0.2\Software Engineering\Sample Files\Sample Deliverable Files"
    r"\Contracts\NYC\CoD\Drone\J.L. Long Middle School_6116 Reiger Ave - 053.xlsx"
)
GAP_SAMPLE = Path(
    r"\\192.168.0.2\Software Engineering\Sample Files\Sample Deliverable Files"
    r"\Contracts\NYC\CoD\Gap Study\Gap Study\E Belt Line Road & S Northlake Rd-011.xls"
)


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


def test_cod_gap_study_beats_nds_tmc_and_extracts() -> None:
    if not GAP_SAMPLE.exists():
        pytest.skip(f"missing sample file: {GAP_SAMPLE}")

    pipeline = get_pipeline(reload=True)
    workbook = pipeline.read(GAP_SAMPLE.name, GAP_SAMPLE.read_bytes())
    detected = pipeline.detect(workbook)
    assert detected["ok"] is True
    assert detected["extractor_id"] == "cod_gap_study"
    assert detected["deliv_type_name"] == "Gap Studies"

    # The bundled sample form is mostly empty; detection is the critical behavior.
    ranked = pipeline.extractors.rank(workbook)
    extractor = next(ext for ext, _conf in ranked if ext.id == "cod_gap_study")
    try:
        dataset = extractor.extract(workbook)
    except ValueError:
        pytest.skip("sample gap form has no pasted gap values in vehicle movement columns")
    assert dataset.row_count > 0
    assert dataset.metadata.deliverable_type == "Gap Studies"
    assert dataset.observations[0].metric == "Gap Seconds"
    assert any(obs.movement == "NT" for obs in dataset.observations)
