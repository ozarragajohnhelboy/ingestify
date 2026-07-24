from __future__ import annotations

from app.count_data.lookups import (
    location_index_lookup_values,
    normalize_location_index,
    resolve_deliv_location_index,
)
from app.ingest.model.canonical import StudyMetadata
from app.ingest.pipeline import _apply_location_hint
from app.ingest.model.canonical import CanonicalDataset


def test_resolve_deliv_location_index_prefers_ui() -> None:
    meta = StudyMetadata(
        deliverable_type="ATR Volume",
        source_file="sample.xlsx",
        location_on="Main Street",
    )
    loc = resolve_deliv_location_index(
        ui_location_index="53",
        station_id=meta.station_id,
        intersection_int_id=meta.intersection_int_id,
        node_id=meta.node_id,
        segment_id=meta.segment_id,
        location_on=meta.location_on,
    )
    assert loc == "053"


def test_normalize_location_index() -> None:
    assert normalize_location_index("53") == "053"
    assert normalize_location_index(" 001 ") == "001"


def test_location_index_lookup_values() -> None:
    assert location_index_lookup_values("53") == ["053", "53"]
    assert location_index_lookup_values("001") == ["001", "1"]


def test_apply_location_hint_always_uses_ui() -> None:
    dataset = CanonicalDataset(
        metadata=StudyMetadata(
            deliverable_type="ATR Volume",
            source_file="sample.xlsx",
            station_id="007",
            location_on="Main Street",
        ),
        observations=[],
        source_format="xlsx",
        extractor_id="test",
    )
    _apply_location_hint(dataset, "53")
    assert dataset.metadata.station_id == "053"
