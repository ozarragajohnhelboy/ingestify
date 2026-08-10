import pytest

from app.routers.ops import _first_street_segment, _format_dim_loc_address, _payload_float


def test_first_street_segment_uses_primary_alias() -> None:
    assert _first_street_segment(
        "Eastex Freeway Feeder Rd/Eastex Fwy/I 69/US 59 NB Frontage Rd"
    ) == "Eastex Freeway Feeder Rd"
    assert _first_street_segment("Rankin Rd/North Main") == "Rankin Rd/North Main"


def test_format_dim_loc_address_builds_intersection_geocode_query() -> None:
    label, geocode = _format_dim_loc_address(
        loc_index="001",
        loc_city="Houston",
        loc_county="Harris County",
        loc_street_ns="Eastex Freeway Feeder Rd/Eastex Fwy/I 69",
        loc_street_ew="Rankin Rd/North Main",
    )
    assert label == "Eastex Freeway Feeder Rd & Rankin Rd/North Main, Houston, Harris County"
    assert geocode == "Eastex Freeway Feeder Rd and Rankin Rd/North Main, Houston, Harris County"


def test_payload_float_parses_coords() -> None:
    assert _payload_float("29.9655") == pytest.approx(29.9655)
    assert _payload_float(None) is None
    assert _payload_float("nope") is None
