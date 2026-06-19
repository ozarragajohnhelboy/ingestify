"""Shared mocks for job_trans_store ingest tests."""
from __future__ import annotations

from unittest.mock import patch

import pytest


@pytest.fixture(autouse=True)
def _mock_vehicle_type_resolver():
    def _resolve(row, *, object_name=None, **_kwargs):
        types = row.get("types")
        if isinstance(types, list):
            return types, None
        if types:
            return [types], None
        return None, None

    with patch("app.services.job_trans_store.VehicleTypeResolver") as mock_cls:
        instance = mock_cls.return_value
        instance.set_default_from_object_name.return_value = None
        instance.resolve.side_effect = _resolve
        yield
