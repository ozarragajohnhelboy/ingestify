from __future__ import annotations

from app.processors.metrocount import build_mc_process_result, detect_mc_txt_kind, normalize_mc_txt_rows, parse_mc_txt_file


def test_extract_mc_loc_index_from_filename() -> None:
    from app.processors.metrocount import extract_mc_loc_index_from_filename

    assert extract_mc_loc_index_from_filename("000123.txt") == "123"
    assert extract_mc_loc_index_from_filename("00004785_EB.prn") == "4785"


def test_detects_volume_and_normalizes_rows(tmp_path) -> None:
    path = tmp_path / "volume.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Input A: 1 - North Bound - Lane= 1",
                "Input B: 2 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00, 5, 2",
                "2026-05-04,01:00, 7, 1",
                "In profile: Events = 99.00 / 153.00 (64.71%)",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert detect_mc_txt_kind(path) == "volume"
    assert parsed is not None
    assert parsed["kind"] == "volume"
    rows = normalize_mc_txt_rows(parsed)
    assert len(rows) == 2
    assert rows[0]["movement"] == "NT"
    assert rows[0]["count_value"] == 5
    assert rows[0]["entry_name"] == "S"
    assert rows[0]["exit_name"] == "N"
    assert rows[0]["lane"] == 1
    assert "source_headers" in rows[0]["payload"]
    assert rows[0]["payload"]["source_headers"].get("kind") == "volume"
    assert rows[0]["payload"]["source_headers"].get("header_lines_raw")
    assert "raw_text" not in rows[0]["payload"]["source_headers"]
    assert parsed.get("header_lines_raw")
    assert any("MetroCount Traffic Executive" in line for line in parsed["header_lines_raw"])
    assert parsed.get("footer_lines_raw")
    assert any("In profile:" in line for line in parsed["footer_lines_raw"])
    assert isinstance(parsed.get("raw_text"), str)


def test_detects_class_and_normalizes_rows(tmp_path) -> None:
    path = tmp_path / "class.txt"
    first_counts = " ".join(["1"] + ["0"] * 12)
    second_counts = " ".join(["0"] * 12 + ["3"])
    path.write_text(
        "\n".join(
            [
                "*BEGIN",
                f"250504 0000 1 {first_counts}",
                f"250504 0100 2 {second_counts}",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert detect_mc_txt_kind(path) == "class"
    assert parsed is not None
    assert parsed["kind"] == "class"
    rows = normalize_mc_txt_rows(parsed)
    assert len(rows) == 2
    assert rows[0]["movement"] == "NT"
    assert rows[0]["types"] == ["FHWA1"]
    assert rows[0]["count_value"] == 1
    assert rows[0]["entry_name"] == "S"
    assert rows[0]["exit_name"] == "N"
    assert rows[0]["lane"] is None
    assert rows[-1]["types"] == ["FHWA13"]
    assert rows[-1]["count_value"] == 3
    assert rows[-1]["lane"] is None
    assert "source_headers" in rows[0]["payload"]
    assert rows[0]["payload"]["source_headers"].get("kind") == "class"
    assert rows[0]["payload"]["source_headers"].get("header_lines_raw")
    assert "raw_text" not in rows[0]["payload"]["source_headers"]
    assert parsed.get("header_lines_raw")
    assert parsed["header_lines_raw"][0].startswith("*BEGIN")
    assert parsed.get("footer_lines_raw") == []
    assert isinstance(parsed.get("raw_text"), str)


def test_build_process_result_returns_auto_classified_payload(tmp_path) -> None:
    path = tmp_path / "auto.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [123.VOL] MAIN ST",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00, 1, 0",
            ]
        ),
        encoding="utf-8",
    )

    result = build_mc_process_result(path)
    assert result is not None
    assert result["kind"] == "volume"
    assert result["row_count"] == 1
    assert result["rows"][0]["count_value"] == 1


def test_class_interval_start_uses_start_of_hour(tmp_path) -> None:
    path = tmp_path / "class-intervals.txt"
    counts = " ".join(["0001"] + ["0000"] * 12)
    path.write_text(
        "\n".join(
            [
                "*BEGIN",
                f"250504 0100 1 {counts}",
                f"250504 2400 2 {counts}",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "class"
    rows = parsed["rows"]
    assert rows[0]["interval_start"].hour == 0
    assert rows[0]["interval_start"].minute == 0
    assert rows[1]["interval_start"].hour == 23
    assert rows[1]["interval_start"].minute == 0


def test_filename_direction_sets_volume_movement(tmp_path) -> None:
    path = tmp_path / "000328386 N.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Input A: 1 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00, 5, 0",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    rows = normalize_mc_txt_rows(parsed)
    assert rows[0]["movement"] == "NT"


def test_filename_direction_sets_class_movement(tmp_path) -> None:
    path = tmp_path / "00004785 W.txt"
    counts = " ".join(["0001"] + ["0000"] * 12)
    path.write_text(
        "\n".join(
            [
                "*BEGIN",
                f"250504 0100 1 {counts}",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    rows = normalize_mc_txt_rows(parsed)
    assert rows[0]["movement"] == "WT"


def test_class_movement_pair_applies_direction_1_and_2_when_filename_has_no_bounds(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    first_counts = " ".join(["0001"] + ["0000"] * 12)
    second_counts = " ".join(["0000"] + ["0001"] + ["0000"] * 11)
    path.write_text(
        "\n".join(
            [
                "*BEGIN",
                f"250504 0100 1 {first_counts}",
                f"250504 0100 2 {second_counts}",
            ]
        ),
        encoding="utf-8",
    )

    result = build_mc_process_result(path, class_movement_pair="ET/WT")
    assert result is not None
    by_dir = {row["payload"]["direction"]: row["movement"] for row in result["rows"]}
    assert by_dir[1] == "ET"
    assert by_dir[2] == "WT"
    assert all(row["lane"] is None for row in result["rows"])


def test_class_movement_pair_supports_reversed_order(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    first_counts = " ".join(["0000"] + ["0001"] + ["0000"] * 11)
    second_counts = " ".join(["0001"] + ["0000"] * 12)
    path.write_text(
        "\n".join(
            [
                "*BEGIN",
                f"250504 0100 1 {first_counts}",
                f"250504 0100 2 {second_counts}",
            ]
        ),
        encoding="utf-8",
    )

    result = build_mc_process_result(path, class_movement_pair="ST/NT")
    assert result is not None
    by_dir = {row["payload"]["direction"]: row["movement"] for row in result["rows"]}
    assert by_dir[1] == "ST"
    assert by_dir[2] == "NT"
    assert all(row["lane"] is None for row in result["rows"])


def test_filename_bound_lane_suffix_sets_single_class_lane(tmp_path) -> None:
    path = tmp_path / "00004785 E2.txt"
    first_counts = " ".join(["0001"] + ["0000"] * 12)
    second_counts = " ".join(["0000", "0001"] + ["0000"] * 11)
    path.write_text(
        "\n".join(
            [
                "*BEGIN",
                f"250504 0100 1 {first_counts}",
                f"250504 0100 2 {second_counts}",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    rows = normalize_mc_txt_rows(parsed)
    assert rows
    assert all(row["movement"] == "ET" for row in rows)
    assert all(row["lane"] == 2 for row in rows)


def test_two_tube_prn_volume_parses_lane_rows_and_direction_token(tmp_path) -> None:
    path = tmp_path / "00000382.prn"
    path.write_text(
        "\n".join(
            [
                "040.ew.sa.pd va39xmfx0000 01 0000 102725 2400 102725 0060 02 2 100    54   210",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 24000000",
                "'                    '                    'sells station road",
                "01 02        0001 0002",
                "00 00",
                "01 01 2 0100 0001 0001",
                "01 01 2 0200 0002 0001",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "volume"
    assert parsed.get("format") == "two_tube"

    rows = normalize_mc_txt_rows(parsed)
    assert len(rows) == 4
    assert rows[0]["lane"] == 1
    assert rows[1]["lane"] == 2
    assert rows[0]["movement"] == "ET"
    assert rows[1]["movement"] == "WT"
    assert rows[0]["entry_name"] == "W"
    assert rows[0]["exit_name"] == "E"
    assert "source_headers" in rows[0]["payload"]
    assert rows[0]["payload"]["source_headers"].get("format") == "two_tube"
    assert rows[0]["payload"]["source_headers"].get("header_lines_raw")
    assert "raw_text" not in rows[0]["payload"]["source_headers"]
    assert parsed.get("header_lines_raw")
    assert parsed["header_lines_raw"][0].startswith("040.ew.sa.pd")
    assert parsed.get("footer_lines_raw") == []
    assert isinstance(parsed.get("raw_text"), str)


def test_class_metadata_includes_footer_lines_for_reconstruction(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    path.write_text(
        "\n".join(
            [
                "*BEGIN 66 01 00004785 0060 0 5.3 0 2",
                "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13",
                "250504 0000 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
                "250504 0000 2 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0001",
                "*END 66 01 00004785 0060 0 5.3 0 2",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "class"
    assert parsed.get("header_lines_raw")
    assert parsed["header_lines_raw"][0].startswith("*BEGIN 66 01 00004785")
    assert parsed.get("footer_lines_raw")
    assert parsed["footer_lines_raw"][0].startswith("*END 66 01 00004785")
