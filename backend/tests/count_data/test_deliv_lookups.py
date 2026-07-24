from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from app.count_data.lookups import (
    entry_exit_from_movement,
    fact_fields_from_observation,
    fhwa_class_number_from_text,
    is_parseable_deliverable_movement,
    is_speed_metric,
    movement_validation_error,
)
from app.ingest.model.canonical import Observation


def test_entry_exit_from_tmc_movement() -> None:
    entry, exit_, movement = entry_exit_from_movement("NBL")
    assert movement == "NBL"
    assert entry == "S"
    assert exit_ == "W"


def test_fhwa_class_number_from_text() -> None:
    assert fhwa_class_number_from_text("CLASS 1") == 1
    assert fhwa_class_number_from_text("Class 13") == 13
    assert fhwa_class_number_from_text("FHWA5") == 5
    assert fhwa_class_number_from_text("F2") == 2
    assert fhwa_class_number_from_text("bin 7") == 7
    assert fhwa_class_number_from_text("9") == 9
    # Non-FHWA labels and out-of-range values return None.
    assert fhwa_class_number_from_text("Autos") is None
    assert fhwa_class_number_from_text("CLASS 99") is None
    assert fhwa_class_number_from_text("") is None


def test_is_speed_metric() -> None:
    assert is_speed_metric("Speed Observation") is True
    assert is_speed_metric("Volume Count") is False


def test_entry_exit_from_approach_movement() -> None:
    entry, exit_, movement = entry_exit_from_movement("NB")
    assert movement == "NB"
    assert entry == "S"
    assert exit_ == "N"

    entry, exit_, movement = entry_exit_from_movement("EB")
    assert movement == "EB"
    assert entry == "W"
    assert exit_ == "E"


def test_fact_fields_split_count_and_speed() -> None:
    count_obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("5"),
        movement="NBL",
        vehicle_class="Auto",
    )
    speed_obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Speed Observation",
        value=Decimal("32.5"),
        movement="NB",
        vehicle_class="Auto",
    )

    class _FakeResolver:
        def resolve(self, tokens):
            del tokens
            return None

    resolver = _FakeResolver()

    class _FakeSession:
        pass

    count_fields = fact_fields_from_observation(
        _FakeSession(), count_obs, filename="test.csv", resolver=resolver
    )
    speed_fields = fact_fields_from_observation(
        _FakeSession(), speed_obs, filename="test.csv", resolver=resolver
    )

    assert count_fields["count_value"] == 5
    assert count_fields["speed"] is None
    assert count_fields["entry_name"] == "S"
    assert speed_fields["speed"] == 32.5
    assert speed_fields["count_value"] is None
    assert speed_fields["entry_name"] == "S"
    assert speed_fields["exit_name"] == "N"


def test_movement_validation_helpers() -> None:
    assert is_parseable_deliverable_movement("NBL") is True
    assert is_parseable_deliverable_movement("IN") is False
    assert movement_validation_error("IN") is None
    assert movement_validation_error("OUTCOME") is not None
    assert movement_validation_error(None) is None
