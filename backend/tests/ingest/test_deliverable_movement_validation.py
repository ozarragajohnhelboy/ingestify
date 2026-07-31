from __future__ import annotations

from datetime import datetime
from decimal import Decimal

import pytest

from app.count_data.lookups import (
    fact_fields_from_observation,
    is_parseable_deliverable_movement,
    movement_token_from_text,
    movement_validation_error,
    resolve_fact_movement_fields,
)
from app.ingest.model.canonical import CanonicalDataset, Observation, StudyMetadata
from app.ingest.validation import validate_dataset


@pytest.mark.parametrize(
    "movement",
    ["NB", "NT", "NBL", "NL", "NEB", "E2L2", "NU", "WB"],
)
def test_parseable_deliverable_movements(movement: str) -> None:
    assert is_parseable_deliverable_movement(movement) is True
    assert movement_validation_error(movement) is None


@pytest.mark.parametrize(
    "movement",
    ["OUTCOME", "N CROSSWALK", "INVALID"],
)
def test_unparseable_deliverable_movements(movement: str) -> None:
    assert is_parseable_deliverable_movement(movement) is False
    assert movement_validation_error(movement) is not None


def test_eastbound_normalizes_to_approach() -> None:
    assert is_parseable_deliverable_movement("EASTBOUND") is True
    assert movement_validation_error("EASTBOUND") is None
    assert movement_token_from_text("EASTBOUND") == "EB"


def test_flow_tokens_are_not_tmc_parseable_but_allowed() -> None:
    assert is_parseable_deliverable_movement("IN") is False
    assert is_parseable_deliverable_movement("OUT") is False
    assert movement_validation_error("IN") is None
    assert movement_validation_error("OUT") is None


def test_empty_movement_is_allowed() -> None:
    assert is_parseable_deliverable_movement(None) is True
    assert is_parseable_deliverable_movement("") is True


def test_validate_dataset_accepts_movement_from_direction_column() -> None:
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="ATR Volume", source_file="sample.xlsx"),
        observations=[
            Observation(
                obs_timestamp=datetime(2024, 6, 1, 8, 0),
                metric="Volume Count",
                value=Decimal("1"),
                direction="NB",
            )
        ],
    )
    result = validate_dataset(dataset)
    assert result.ok is True


def test_validate_dataset_warns_but_accepts_missing_value() -> None:
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="Bikes and Peds", source_file="sample.xlsx"),
        observations=[
            Observation(
                obs_timestamp=datetime(2026, 4, 10, 17, 50),
                metric="Bike Count",
                value=None,
                movement=None,
                vehicle_class=None,
            )
        ],
    )
    result = validate_dataset(dataset)
    assert result.ok is True
    assert any("missing value" in warning for warning in result.warnings)


def test_validate_dataset_warns_but_accepts_unmapped_movement() -> None:
    dataset = CanonicalDataset(
        metadata=StudyMetadata(deliverable_type="Drone", source_file="sample.xlsx"),
        observations=[
            Observation(
                obs_timestamp=datetime(2024, 6, 1, 8, 0),
                metric="Volume Count",
                value=Decimal("1"),
                movement="OUTCOME",
            )
        ],
    )
    result = validate_dataset(dataset)
    assert result.ok is True
    assert any("OUTCOME" in warning for warning in result.warnings)


def test_fact_fields_use_direction_column_for_movement() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        direction="NB",
    )

    class _FakeResolver:
        def resolve(self, tokens):
            del tokens
            return None

    class _FakeSession:
        pass

    fields = fact_fields_from_observation(
        _FakeSession(), obs, filename="sample.xlsx", resolver=_FakeResolver()
    )
    assert fields["movement"] == "NB"
    assert fields["entry_name"] == "S"
    assert fields["exit_name"] == "N"


def test_resolve_fact_movement_fields_exact_od_legs() -> None:
    """LA OD rows must not synthesize movement from entry/exit alone."""
    obs = Observation(
        obs_timestamp=datetime(2026, 4, 10, 17, 49, 53),
        metric="Bike Count",
        value=Decimal("1"),
        entry_name="W",
        exit_name="S",
        movement=None,
        direction=None,
        dimensions={"exact_od_legs": True},
    )
    entry_name, exit_name, movement = resolve_fact_movement_fields(obs)
    assert entry_name == "W"
    assert exit_name == "S"
    assert movement is None

    obs_crossing = Observation(
        obs_timestamp=datetime(2026, 4, 10, 19, 44, 10),
        metric="Volume Count",
        value=None,
        entry_name=None,
        exit_name=None,
        movement=None,
        direction="EB",
        dimensions={"exact_od_legs": True, "incomplete": True},
    )
    entry_name, exit_name, movement = resolve_fact_movement_fields(obs_crossing)
    assert entry_name is None
    assert exit_name is None
    assert movement == "EB"


def test_fact_fields_persist_flow_direction_alone() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        direction="IN",
    )

    class _FakeResolver:
        def resolve(self, tokens):
            del tokens
            return None

    class _FakeSession:
        pass

    fields = fact_fields_from_observation(
        _FakeSession(), obs, filename="sample.xlsx", resolver=_FakeResolver()
    )
    assert fields["movement"] == "IN"
    assert fields["entry_name"] is None
    assert fields["exit_name"] is None


def test_fact_fields_compose_approach_and_flow() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        movement="EB",
        direction="IN",
    )

    class _FakeResolver:
        def resolve(self, tokens):
            del tokens
            return None

    class _FakeSession:
        pass

    fields = fact_fields_from_observation(
        _FakeSession(), obs, filename="sample.xlsx", resolver=_FakeResolver()
    )
    assert fields["movement"] == "EB"
    assert fields["entry_name"] == "W"
    assert fields["exit_name"] == "E"


def test_fact_fields_store_unmapped_movement_without_raising() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        movement="OUTCOME",
    )

    class _FakeResolver:
        def resolve(self, tokens):
            del tokens
            return None

    class _FakeSession:
        pass

    fields = fact_fields_from_observation(
        _FakeSession(), obs, filename="sample.xlsx", resolver=_FakeResolver()
    )
    assert fields["movement"] == "OUTCOME"
    assert fields["entry_name"] is None
    assert fields["exit_name"] is None
    assert fields["count_value"] == 3
