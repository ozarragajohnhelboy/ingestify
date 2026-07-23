from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from app.count_data.lookups import entry_exit_from_movement, fact_fields_from_observation, is_speed_metric
from app.ingest.model.canonical import Observation


def test_entry_exit_from_tmc_movement() -> None:
    entry, exit_, movement = entry_exit_from_movement("NBL")
    assert movement == "NBL"
    assert entry == "S"
    assert exit_ == "W"


def test_is_speed_metric() -> None:
    assert is_speed_metric("Speed Observation") is True
    assert is_speed_metric("Volume Count") is False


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
