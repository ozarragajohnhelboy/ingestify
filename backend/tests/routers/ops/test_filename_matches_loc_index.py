"""Analytics loc_index filename matching must not treat project digits as a location."""

from app.routers.ops import filename_matches_loc_index, _sql_filename_matches_loc_index


def test_bt_filename_001_does_not_match_project_digits_450017() -> None:
    """Regression: POSITION('001' IN '26-450017…') was true because 450017 contains 001."""
    assert not filename_matches_loc_index("26-450017 Bikes-002.csv", "001")
    assert not filename_matches_loc_index("26-450017 Cars-003.csv", "001")
    assert not filename_matches_loc_index(
        "Manual-counts/26-450017/26-450017 Pedestrians-002.csv",
        "001",
    )


def test_bt_filename_001_matches_location_token() -> None:
    assert filename_matches_loc_index("26-450017 Bikes-001.csv", "001")
    assert filename_matches_loc_index("26-450017 Cars-001(9).csv", "001")
    assert filename_matches_loc_index("26-450017-001.csv", "001")
    assert filename_matches_loc_index("Bikes-001.csv", "001")


def test_numeric_location_aliases_match_across_raw_types() -> None:
    """TRJ stores loc_index 1; BT/MetroCount filenames and indexes pad to 001."""
    assert filename_matches_loc_index("Bikes-001.csv", "1")
    assert filename_matches_loc_index("26-450017 Cars-001(9).csv", "1")
    assert filename_matches_loc_index("001 NB.txt", "1")
    assert filename_matches_loc_index("1 NB.txt", "001")
    assert filename_matches_loc_index("001.txt", "1")
    assert not filename_matches_loc_index("Bikes-002.csv", "1")
    assert not filename_matches_loc_index("123 NB.txt", "1")


def test_bt_filename_002_and_003_still_match() -> None:
    assert filename_matches_loc_index("26-450017 Bikes-002.csv", "002")
    assert filename_matches_loc_index("26-450017 Bikes-003.csv", "003")
    assert not filename_matches_loc_index("26-450017 Bikes-001.csv", "002")


def test_metrocount_leading_site_prefix_still_matches() -> None:
    assert filename_matches_loc_index("123 NB.txt", "123")
    assert filename_matches_loc_index("123.txt", "123")
    assert not filename_matches_loc_index("999 NB.txt", "123")


def test_sql_helper_emits_token_regex_not_position() -> None:
    sql = _sql_filename_matches_loc_index("d.file_name")
    assert "POSITION" not in sql.upper()
    assert "~" in sql
    assert ":loc_index" in sql
    assert "LTRIM" in sql
    assert "LPAD" in sql
