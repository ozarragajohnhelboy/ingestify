from app.services.location_index import (
    filename_matches_loc_index,
    sql_filename_matches_loc_index,
    sql_location_index_equals,
    sql_path_contains_project_location,
)


def test_sql_location_index_equals_treats_padded_and_unpadded_as_same() -> None:
    sql = sql_location_index_equals("l.loc_index", param="loc_index")
    assert "LTRIM" in sql
    assert ":loc_index" in sql
    assert "l.loc_index" in sql


def test_sql_path_contains_project_location_uses_numeric_aliases() -> None:
    sql = sql_path_contains_project_location(
        "d.payload->>'source_prefix'",
        project_param="project_code",
        loc_param="location_id",
    )
    assert "LPAD" in sql
    assert ":project_code" in sql
    assert ":location_id" in sql


def test_filename_match_aliases_do_not_cross_other_location_tokens() -> None:
    assert filename_matches_loc_index("Cars-001.csv", "1")
    assert filename_matches_loc_index("001 NB.txt", "1")
    assert not filename_matches_loc_index("Cars-002.csv", "001")
    assert not filename_matches_loc_index("26-450017 Bikes-002.csv", "1")


def test_sql_filename_helper_keeps_bound_param() -> None:
    sql = sql_filename_matches_loc_index("d.file_name", param="loc_index")
    assert ":loc_index" in sql
    assert "d.file_name" in sql
