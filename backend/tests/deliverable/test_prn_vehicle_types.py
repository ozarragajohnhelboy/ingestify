"""Class PRN uses FHWA column labels; Volume PRN leaves vehicle_type unset."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from app.count_data.lookups import resolve_vehicle_type
from app.count_data.transformers import transform_parsed_deliverable
from app.deliverable.deliverable_parse import (
    _parse_fixed_width_prn,
    _parse_metrocount,
    parse_deliverable_file,
)
from app.ingest.model.canonical import Observation

SAMPLE_ROOT = Path(r"C:\Users\nds-25217\Documents\Sample Deliverable Files")


@pytest.mark.skipif(not SAMPLE_ROOT.exists(), reason="Sample deliverable folder not available")
def test_volume_prn_has_no_vehicle_class() -> None:
    path = SAMPLE_ROOT / r"Contracts\NYC\Louisana\Volume PRN\571000435.PRN"
    if not path.exists():
        path = SAMPLE_ROOT / r"Contracts\NYC\PennDOT\VOLUME Study\392884 (One tube Setup)\Final Deliverable\392884.PRN"
    assert path.exists()
    parsed = parse_deliverable_file(filename=path.name, payload=path.read_bytes(), project_code_hint=None)
    assert (parsed.parse_summary or {}).get("kind") == "volume"
    observations = transform_parsed_deliverable(parsed)
    assert observations
    assert all(o.class_code in (None, "") for o in observations)
    assert all(o.fhwa_class_number is None for o in observations)


@pytest.mark.skipif(not SAMPLE_ROOT.exists(), reason="Sample deliverable folder not available")
def test_class_prn_uses_fhwa_from_header_columns() -> None:
    path = (
        SAMPLE_ROOT
        / r"Contracts\NYC\PennDOT\CLASS Study\11394 (criss cross)\Final Deliverable\11394E1.PRN"
    )
    assert path.exists()
    parsed = _parse_fixed_width_prn(path.name, path.read_bytes(), None)
    assert parsed is not None
    assert (parsed.parse_summary or {}).get("kind") == "class"
    labels = (parsed.parse_summary or {}).get("class_column_labels")
    assert labels == [f"FHWA{n}" for n in range(1, 14)]
    observations = transform_parsed_deliverable(parsed)
    assert observations
    assert {o.class_code for o in observations} == {f"FHWA{n}" for n in range(1, 14)}
    assert {o.fhwa_class_number for o in observations} == set(range(1, 14))
    assert all(o.metric_name == "Class Count" for o in observations)
    assert "Auto" not in {o.class_code for o in observations}
    assert "BT-AUTO" not in {o.class_code for o in observations}


def test_resolve_vehicle_type_skips_unlabeled_volume_count() -> None:
    obs = Observation(
        obs_timestamp=datetime(2026, 1, 1, 8, 0),
        metric="Volume Count",
        value=Decimal("3"),
        movement="LANE_1",
        vehicle_class=None,
    )

    class _Resolver:
        def resolve(self, tokens):
            if not tokens:
                return None
            raise AssertionError(f"should not resolve unlabeled volume: {tokens}")

    assert resolve_vehicle_type(MagicMock(), obs, filename="vol.prn", resolver=_Resolver()) is None


def test_resolve_vehicle_type_maps_fhwa_class_prn() -> None:
    import uuid

    fhwa2 = uuid.uuid4()

    class _Row:
        vehicle_type_id = fhwa2
        type_code = "FHWA2"
        manual_count_folder = None
        legacy_codes = ["FHWA2"]
        is_active = True

    class _ScalarResult:
        def all(self):
            return [_Row()]

    class _FakeSession:
        def connection(self):
            return object()

        def scalars(self, _stmt):
            return _ScalarResult()

    from app.count_data.lookups import VehicleTypeResolver

    with patch("app.count_data.lookups.ensure_vehicle_types_ready", return_value=0):
        resolver = VehicleTypeResolver(_FakeSession(), auto_register=False)
    obs = Observation(
        obs_timestamp=datetime(2026, 1, 1, 1, 0),
        metric="Class Count",
        value=Decimal("24"),
        movement="01",
        vehicle_class="FHWA2",
        fhwa_class_number=2,
    )
    assert resolve_vehicle_type(_FakeSession(), obs, filename="class.prn", resolver=resolver) == fhwa2


def test_metrocount_class_uses_column_labels(monkeypatch) -> None:
    """Remapped *CLASS headers (e.g. 02 01 03…) must drive FHWA codes."""

    def _fake_parse(_path):
        return {
            "kind": "class",
            "interval_minutes": 60,
            "class_column_labels": [2, 1, 3],
            "rows": [
                {
                    "interval_start": datetime(2026, 1, 1, 1, 0),
                    "direction": 1,
                    "class_counts": [10, 20, 30],
                }
            ],
            "site_id": "1",
            "site_name": "Test",
            "source_file": "sample.prn",
        }

    monkeypatch.setattr(
        "app.deliverable.deliverable_parse.parse_mc_txt_file",
        _fake_parse,
    )
    parsed = _parse_metrocount("sample.prn", b"placeholder", None)
    row = (parsed.parse_summary or {})["rows"][0]
    assert row["class_counts"] == {"FHWA2": 10, "FHWA1": 20, "FHWA3": 30}
    observations = transform_parsed_deliverable(parsed)
    assert {(o.class_code, int(o.value)) for o in observations} == {
        ("FHWA2", 10),
        ("FHWA1", 20),
        ("FHWA3", 30),
    }
