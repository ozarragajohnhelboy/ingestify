from __future__ import annotations

from app.deliverable.deliverable_types import deliverable_type_catalog, deliverable_type_uuid


def test_deliverable_type_uuid_is_stable() -> None:
    first = deliverable_type_uuid("Parking")
    second = deliverable_type_uuid("Parking")
    assert first == second
    assert str(first) != str(deliverable_type_uuid("ATR Volume"))


def test_deliverable_type_catalog_uses_uuid_strings() -> None:
    catalog = deliverable_type_catalog()
    assert len(catalog) >= 10
    for row in catalog:
        assert isinstance(row["deliv_type_id"], str)
        assert len(row["deliv_type_id"]) == 36
        assert row["deliv_type_name"]
