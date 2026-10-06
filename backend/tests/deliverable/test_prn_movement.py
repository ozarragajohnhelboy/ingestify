from app.deliverable.prn_movement import (
    apply_deliverable_prn_movement,
    normalize_deliverable_prn_movement,
    resolve_deliverable_prn_movement,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from decimal import Decimal
from datetime import datetime, timezone

import pytest


def test_resolve_from_compact_filename():
    assert resolve_deliverable_prn_movement("11394E1.prn") == "ET"
    assert resolve_deliverable_prn_movement("19284N.PRN") == "NT"
    assert resolve_deliverable_prn_movement("26563W.prn") == "WT"


def test_resolve_tmc_and_synchro_from_filename():
    assert resolve_deliverable_prn_movement("120066_NL.prn") == "NL"
    assert resolve_deliverable_prn_movement("120066_NBL.prn") == "NL"
    assert resolve_deliverable_prn_movement("11394SR1.prn") == "SR"


def test_resolve_override_when_filename_has_no_direction():
    assert resolve_deliverable_prn_movement("392884.PRN", movement_override="ST") == "ST"
    assert resolve_deliverable_prn_movement("392884.PRN", movement_override="south") == "ST"
    assert resolve_deliverable_prn_movement("392884.PRN", movement_override="north left") == "NL"
    assert resolve_deliverable_prn_movement("392884.PRN", movement_override="NBL") == "NL"


def test_filename_wins_over_override():
    assert resolve_deliverable_prn_movement("11394E1.prn", movement_override="NT") == "ET"


def test_rejects_non_tmc_tokens():
    assert normalize_deliverable_prn_movement("LANE_1") is None
    assert normalize_deliverable_prn_movement("DIR_01") is None
    assert resolve_deliverable_prn_movement("392884.PRN", movement_override="LANE_1") is None


def test_normalize_approach_and_compound_words():
    assert normalize_deliverable_prn_movement("NB") == "NT"
    assert normalize_deliverable_prn_movement("N") == "NT"
    assert normalize_deliverable_prn_movement("NORTHLEFT") == "NL"
    assert normalize_deliverable_prn_movement("SOUTHBOUNDRIGHT") == "SR"
    assert normalize_deliverable_prn_movement("") is None
    assert normalize_deliverable_prn_movement(None) is None


def test_resolve_empty_and_non_prn_apply():
    assert resolve_deliverable_prn_movement("") is None
    assert resolve_deliverable_prn_movement(".prn") is None
    from app.deliverable.prn_movement import _movement_from_prn_filename

    assert _movement_from_prn_filename(".prn") is None
    assert _movement_from_prn_filename(None) is None
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="CSV"),
        observations=[],
        source_format="csv",
    )
    apply_deliverable_prn_movement(dataset, filename="site.csv", movement_override="NL")


def test_apply_maps_through_pair_to_lane_rows():
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="PRN", source_file="392884.PRN"),
        observations=[
            Observation(
                obs_timestamp=datetime(2025, 1, 1, tzinfo=timezone.utc),
                metric="Volume Count",
                value=Decimal("3"),
                movement="LANE_1",
            ),
            Observation(
                obs_timestamp=datetime(2025, 1, 1, hour=1, tzinfo=timezone.utc),
                metric="Volume Count",
                value=Decimal("5"),
                movement="LANE_2",
            ),
        ],
        source_format="prn_fixed_width_volume",
    )
    apply_deliverable_prn_movement(dataset, filename="392884.PRN", movement_override="NT")
    assert [obs.movement for obs in dataset.observations] == ["NT", "ST"]


def test_apply_through_pair_for_class_direction_rows():
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="PRN", source_file="392884.PRN"),
        observations=[
            Observation(
                obs_timestamp=datetime(2025, 1, 1, tzinfo=timezone.utc),
                metric="Class Count",
                value=Decimal("3"),
                movement="1",
            ),
            Observation(
                obs_timestamp=datetime(2025, 1, 1, tzinfo=timezone.utc),
                metric="Class Count",
                value=Decimal("5"),
                movement="2",
            ),
        ],
        source_format="prn_fixed_width_class",
    )
    apply_deliverable_prn_movement(dataset, filename="392884.PRN", movement_override="ET")
    assert [obs.movement for obs in dataset.observations] == ["ET", "WT"]


def test_apply_non_through_filename_still_single_movement():
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="PRN", source_file="120066_NL.prn"),
        observations=[
            Observation(
                obs_timestamp=datetime(2025, 1, 1, tzinfo=timezone.utc),
                metric="Volume Count",
                value=Decimal("3"),
                movement="LANE_1",
            ),
            Observation(
                obs_timestamp=datetime(2025, 1, 1, tzinfo=timezone.utc),
                metric="Volume Count",
                value=Decimal("5"),
                movement="LANE_2",
            ),
        ],
        source_format="prn_fixed_width_volume",
    )
    apply_deliverable_prn_movement(dataset, filename="120066_NL.prn", movement_override=None)
    assert {obs.movement for obs in dataset.observations} == {"NL"}


def test_apply_requires_movement_when_missing():
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="PRN"),
        observations=[
            Observation(
                obs_timestamp=datetime(2025, 1, 1, tzinfo=timezone.utc),
                metric="Volume Count",
                value=Decimal("1"),
                movement="LANE_1",
            )
        ],
        source_format="prn_fixed_width_volume",
    )
    with pytest.raises(ValueError, match="movement"):
        apply_deliverable_prn_movement(dataset, filename="392884.PRN", movement_override=None)
