"""db_plotter helpers: re-upload should update, not duplicate."""

from unittest.mock import patch

from app.services.db_plotter import _dim_loc_update_sets


@patch("app.services.db_plotter._dim_loc_has", return_value=False)
def test_dim_loc_update_sets_includes_streets_on_reupload(_mock_dim_loc_has):
    """Street columns are always updated; schema checks are mocked (no DB/GCS env)."""
    sets, params = _dim_loc_update_sets(
        location_index="001",
        ns="Main St",
        ew="Oak Ave",
        city="Toronto",
        source_file="26-430064_Locations_List.xls",
    )
    assert "loc_street_ns = :ns" in sets
    assert "loc_street_ew = :ew" in sets
    assert params["ns"] == "Main St"
    assert params["ew"] == "Oak Ave"
