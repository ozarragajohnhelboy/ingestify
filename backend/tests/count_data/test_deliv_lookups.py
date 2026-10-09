from __future__ import annotations

from datetime import datetime
from decimal import Decimal

import json

from unittest.mock import patch

from app.count_data.lookups import (
    VehicleTypeResolver,
    entry_exit_from_movement,
    fact_fields_from_observation,
    fhwa_class_number_from_text,
    interval_payload,
    is_parseable_deliverable_movement,
    is_speed_metric,
    movement_validation_error,
    resolve_vehicle_type,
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
    # mph-bin vehicle counts must NOT be treated as speed readings
    assert is_speed_metric("Speed Bin Count") is False


def test_fact_fields_speed_bin_count_uses_count_value() -> None:
    """SPD template bins (5-15 mph, …) plot as count_value with movement filled."""
    bin_obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Speed Bin Count",
        value=Decimal("7"),
        movement="NB",
        direction="NB",
        vehicle_class="Auto",
        lane="5-15",
        dimensions={"speed_bin": "5-15"},
    )

    class _FakeResolver:
        def resolve(self, tokens):
            # Auto / BT-AUTO style
            upper = {str(t).upper() for t in tokens}
            if upper & {"AUTO", "BT-AUTO"}:
                return "vt-auto-uuid"
            return None

    fields = fact_fields_from_observation(
        type("_FakeSession", (), {})(),
        bin_obs,
        filename="speed.xlsx",
        resolver=_FakeResolver(),
    )
    assert fields["count_value"] == 7
    assert fields["speed"] is None
    assert fields["movement"] == "NB"
    assert fields["entry_name"] == "S"
    assert fields["exit_name"] == "N"
    assert fields["vehicle_type_id"] == "vt-auto-uuid"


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


def test_interval_payload_includes_speed_bins() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Speed Bin Count",
        value=Decimal("3"),
        movement="NB",
        lane="5-15",
        dimensions={"speed_bin": "5-15"},
    )
    payload = json.loads(interval_payload(worksheet="SPD", observations=[obs]) or "{}")
    assert payload["worksheet"] == "SPD"
    assert payload["speed_bin"] == "5-15"


def test_interval_payload_includes_gap_bins_and_safe_gap() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Gap Bin Count",
        value=Decimal("4"),
        movement="EB",
        vehicle_class="1-5",
        worksheet="EB",
        dimensions={"gap_bin_seconds": "1-5", "safe_gap_time_seconds": 27},
    )
    payload = json.loads(interval_payload(worksheet="EB", observations=[obs]) or "{}")
    assert payload["safe_gap_time_seconds"] == 27.0
    assert payload["gap_bins"] == [{"gap_bin_seconds": "1-5", "count": 4.0}]


def test_interval_payload_gap_bin_falls_back_to_vehicle_class() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Gap Bin Count",
        value=Decimal("2"),
        movement="WB",
        vehicle_class=">29",
        dimensions={"safe_gap_time_seconds": "not-a-number"},
    )
    payload = json.loads(interval_payload(worksheet=None, observations=[obs]) or "{}")
    assert payload["gap_bins"] == [{"gap_bin_seconds": ">29", "count": 2.0}]
    assert "safe_gap_time_seconds" not in payload


@patch("app.count_data.lookups.ensure_vehicle_types_ready", return_value=0)
def test_resolve_vehicle_type_skips_gap_study_bins(_mock_ready) -> None:
    import uuid

    auto_id = uuid.uuid4()

    class _Row:
        vehicle_type_id = auto_id
        type_code = "BT-AUTO"
        manual_count_folder = "AUTO"
        legacy_codes = ["AUTO"]

    class _ScalarResult:
        def all(self):
            return [_Row()]

    class _FakeSession:
        def connection(self):
            return object()

        def scalars(self, _stmt):
            return _ScalarResult()

    resolver = VehicleTypeResolver(_FakeSession(), auto_register=True)
    gap_obs = Observation(
        obs_timestamp=datetime(2026, 2, 25, 7, 0),
        metric="Gap Bin Count",
        value=Decimal("2"),
        movement="EB",
        vehicle_class="1-5",
        dimensions={"gap_bin_seconds": "1-5"},
    )
    assert resolve_vehicle_type(_FakeSession(), gap_obs, filename="gap.xls", resolver=resolver) is None

    # Hour-like bin labels must not map to FHWA vehicle classes.
    hour_bin = Observation(
        obs_timestamp=datetime(2026, 2, 25, 7, 0),
        metric="Gap Bin Count",
        value=Decimal("1"),
        movement="EB",
        vehicle_class="7",
        dimensions={"gap_bin_seconds": "7"},
    )
    assert resolve_vehicle_type(_FakeSession(), hour_bin, filename="gap.xls", resolver=resolver) is None

    unlabeled_gap = Observation(
        obs_timestamp=datetime(2026, 2, 25, 7, 0),
        metric="Gap Bin Count",
        value=Decimal("1"),
        movement="EB",
    )
    assert resolve_vehicle_type(_FakeSession(), unlabeled_gap, filename="gap.xls", resolver=resolver) is None

    paste_gap = Observation(
        obs_timestamp=datetime(2026, 2, 25, 7, 0),
        metric="Gap Seconds",
        value=Decimal("4.5"),
        movement="NBL",
    )
    assert resolve_vehicle_type(_FakeSession(), paste_gap, filename="gap.xls", resolver=resolver) is None


@patch("app.count_data.lookups.ensure_vehicle_types_ready", return_value=0)
def test_resolve_vehicle_type_speed_bin_without_class_still_defaults_auto(_mock_ready) -> None:
    import uuid

    auto_id = uuid.uuid4()

    class _Row:
        vehicle_type_id = auto_id
        type_code = "BT-AUTO"
        manual_count_folder = "AUTO"
        legacy_codes = ["AUTO"]

    class _ScalarResult:
        def all(self):
            return [_Row()]

    class _FakeSession:
        def connection(self):
            return object()

        def scalars(self, _stmt):
            return _ScalarResult()

    obs = Observation(
        obs_timestamp=datetime(2026, 2, 25, 7, 0),
        metric="Speed Bin Count",
        value=Decimal("3"),
        movement="EB",
        lane="5-15",
        dimensions={"speed_bin": "5-15"},
    )
    resolver = VehicleTypeResolver(_FakeSession(), auto_register=True)
    assert resolve_vehicle_type(_FakeSession(), obs, filename="speed.xlsx", resolver=resolver) == auto_id


def test_vehicle_type_code_from_label_nyc_deliverable_classes() -> None:
    from app.services.vehicle_type_constants import vehicle_type_code_from_label

    assert vehicle_type_code_from_label("Autos") == "BT-AUTO"
    assert vehicle_type_code_from_label("Taxi") == "BT-TAXI"
    assert vehicle_type_code_from_label("Commercial Vehicle") == "BT-CV"
    assert vehicle_type_code_from_label("Heavy Truck") == "BT-TRUCKS"
    assert vehicle_type_code_from_label("School Bus") == "BT-SCHOOL-BUSES"
    assert vehicle_type_code_from_label("Other Bus") == "BT-OTHER-BUSES"
    assert vehicle_type_code_from_label("Medium Truck") == "BT-MT"


def test_interval_payload_empty_observations_returns_none() -> None:
    assert interval_payload(worksheet=None, observations=[]) is None


def test_interval_payload_includes_source_cells() -> None:
    obs = Observation(
        obs_timestamp=datetime(2024, 6, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        movement="NL",
        dimensions={"source_row": 42, "source_column": "NL"},
    )
    payload = json.loads(interval_payload(worksheet="Bikes", observations=[obs]) or "{}")
    assert payload["source_cells"] == [
        {"row": 42, "column": "NL", "movement": "NL", "value": 3.0}
    ]


@patch("app.count_data.lookups.ensure_vehicle_types_ready", return_value=0)
def test_deliv_vehicle_type_resolver_auto_registers_unknown_class(_mock_ready) -> None:
    import uuid

    class _ScalarResult:
        def __init__(self, rows):
            self._rows = rows

        def all(self):
            return self._rows

    class _FakeSession:
        def connection(self):
            return object()

        def scalars(self, _stmt):
            return _ScalarResult([])

    registered: list[str] = []
    new_id = uuid.uuid4()

    def _fake_register(conn, **kwargs):
        del conn
        registered.append(kwargs["type_code"])
        return kwargs["type_code"], str(new_id)

    with patch(
        "app.services.vehicle_type_lookup.register_bt_csv_vehicle_type",
        side_effect=_fake_register,
    ):
        resolver = VehicleTypeResolver(_FakeSession(), auto_register=True)
        vid = resolver.resolve(["Medium Truck"])

    assert vid == new_id
    assert registered == ["BT-MEDIUM-TRUCK"]


@patch("app.count_data.lookups.ensure_vehicle_types_ready", return_value=0)
def test_resolve_vehicle_type_maps_nyc_autos_via_alias(_mock_ready) -> None:
    import uuid

    auto_id = uuid.uuid4()

    class _Row:
        vehicle_type_id = auto_id
        type_code = "BT-AUTO"
        manual_count_folder = "AUTO"
        legacy_codes = ["AUTO"]

    class _ScalarResult:
        def all(self):
            return [_Row()]

    class _FakeSession:
        def connection(self):
            return object()

        def scalars(self, _stmt):
            return _ScalarResult()

    obs = Observation(
        obs_timestamp=datetime(2026, 3, 3, 8, 0),
        metric="Volume Count",
        value=Decimal("2"),
        movement="WB",
        vehicle_class="Autos",
    )
    resolver = VehicleTypeResolver(_FakeSession(), auto_register=True)
    assert resolve_vehicle_type(_FakeSession(), obs, filename="day1.xlsx", resolver=resolver) == auto_id
