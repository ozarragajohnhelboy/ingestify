from __future__ import annotations

import pytest

from app.trj.trj_identity import normalize_trj_identifier, validate_trj_identifier


def test_normalize_trj_identifier_uppercases_letters() -> None:
    assert normalize_trj_identifier("abc-123") == "ABC-123"


def test_validate_trj_identifier_accepts_long_alphanumeric_hyphen_id() -> None:
    assert validate_trj_identifier("abc-123-xyz-00000000000000000000", "Project ID") == (
        "ABC-123-XYZ-00000000000000000000"
    )


def test_validate_trj_identifier_rejects_enye_in_typed_id() -> None:
    with pytest.raises(ValueError, match="letters, numbers, and hyphens"):
        validate_trj_identifier("caña-123", "Project ID")


def test_validate_trj_identifier_rejects_other_special_characters() -> None:
    with pytest.raises(ValueError, match="letters, numbers, and hyphens"):
        validate_trj_identifier("ABC_123", "Project ID")
