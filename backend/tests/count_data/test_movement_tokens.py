from __future__ import annotations

from app.count_data.lookups import (
    header_movement_token,
    is_aggregate_movement_label,
    movement_token_from_text,
    resolve_obs_movement,
    should_skip_observation_for_plot,
)
from app.ingest.model.canonical import Observation
from datetime import datetime
from decimal import Decimal


def test_aggregate_movement_labels_are_detected() -> None:
    assert is_aggregate_movement_label("TOTAL") is True
    assert is_aggregate_movement_label("Totals") is True
    assert is_aggregate_movement_label("% OF TOTALS") is True
    assert is_aggregate_movement_label("DAILY TOTAL") is True
    assert is_aggregate_movement_label("SUM") is True
    assert is_aggregate_movement_label("NB") is False
    assert is_aggregate_movement_label("EB IN") is False


def test_should_skip_total_observations_for_plot() -> None:
    total_obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("10"),
        movement="TOTAL",
    )
    approach_obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("10"),
        movement="NB",
    )
    assert should_skip_observation_for_plot(total_obs) is True
    assert should_skip_observation_for_plot(approach_obs) is False


def test_movement_token_from_text() -> None:
    assert movement_token_from_text("NB") == "NB"
    assert movement_token_from_text("northbound") == "NB"
    assert movement_token_from_text("NBL") == "NBL"
    assert movement_token_from_text("IN") is None


def test_header_movement_token() -> None:
    assert header_movement_token("NB") == "NB"
    assert header_movement_token("Northbound") == "NB"
    assert header_movement_token("Total") is None


def test_resolve_obs_movement_composes_approach_and_flow() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("1"),
        movement="IN",
        direction="NB",
    )
    assert resolve_obs_movement(obs) == "NB IN"


def test_resolve_obs_movement_persists_flow_alone() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("1"),
        direction="OUT",
    )
    assert resolve_obs_movement(obs) == "OUT"
