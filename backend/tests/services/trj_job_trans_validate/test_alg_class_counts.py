"""FHWA class counts for the ALG report's Class tab."""

from datetime import datetime

from app.trj.alg_class_counts import add_class_counts, fhwa_class_tokens

SLOT = datetime(2026, 5, 5, 7, 0)


def test_fhwa_class_tokens_keeps_only_classes_one_to_thirteen() -> None:
    assert fhwa_class_tokens(["fhwa2", "BIKE", "FHWA14", "FHWA0", "x"]) == ["FHWA2"]


def test_add_class_counts_sums_rows_into_the_interval_and_movement() -> None:
    counts: dict = {}
    add_class_counts(counts, SLOT, "NT", ["FHWA2"], 3)
    add_class_counts(counts, SLOT, "NT", ["FHWA2"], 4)
    add_class_counts(counts, SLOT, "ST", ["FHWA5"], 1)
    assert counts == {SLOT: {"NT": {"FHWA2": 7}, "ST": {"FHWA5": 1}}}


def test_add_class_counts_counts_each_class_token_of_a_row() -> None:
    counts: dict = {}
    add_class_counts(counts, SLOT, "NT", ["FHWA2", "FHWA3", "BIKE"], 2)
    assert counts[SLOT]["NT"] == {"FHWA2": 2, "FHWA3": 2}


def test_add_class_counts_skips_bike_only_and_empty_counts() -> None:
    counts: dict = {}
    add_class_counts(counts, SLOT, "NT", ["BIKE"], 5)
    add_class_counts(counts, SLOT, "NT", ["FHWA2"], 0)
    assert counts == {}
