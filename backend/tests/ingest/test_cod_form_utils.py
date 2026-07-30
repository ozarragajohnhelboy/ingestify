from __future__ import annotations

from app.count_data.lookups import fact_fields_from_observation, resolve_fact_movement_fields
from app.ingest.extractors.adapters.cod_form_utils import location_index_from_filename
from app.ingest.model.canonical import Observation
from datetime import datetime
from decimal import Decimal


def test_location_index_from_filename_dash_suffix() -> None:
    assert location_index_from_filename("J.L. Long Middle School_6116 Reiger Ave - 053.xlsx") == "053"
    assert location_index_from_filename("#2025-90 Anita Street & Matilda Street-012.xlsx") == "012"
    assert location_index_from_filename("Coles Manor Pl_NO N Carroll Ave-005.xls") == "005"


def test_location_index_from_filename_project_code_suffix() -> None:
    assert location_index_from_filename("26-470016-001_Volume_University Dr.xlsx") == "001"


def test_location_index_from_filename_brackets() -> None:
    assert location_index_from_filename("Site [42] Drone Counts.xlsx") == "042"


def test_drone_fact_fields_keep_direction_only_movement() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        movement="EB",
        direction="IN",
    )
    entry, exit_, movement = resolve_fact_movement_fields(obs)
    assert movement == "EB"
    assert entry == "W"
    assert exit_ == "E"

    class _FakeResolver:
        def resolve(self, tokens):
            del tokens
            return None

    fields = fact_fields_from_observation(
        object(), obs, filename="drone.xlsx", resolver=_FakeResolver()
    )
    assert fields["movement"] == "EB"
