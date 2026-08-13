from __future__ import annotations

from app.metrocount.mc_parse import (
    _class_direction_movements,
    _detect_prn_time_semantics,
    _mc_volume_row_payload,
    _parse_class_movement_pair,
    _prn_last_start_slot_hhmm,
    build_mc_process_result,
    detect_mc_txt_kind,
    extract_mc_lane_from_filename,
    extract_mc_movement_from_filename,
    extract_mc_site_id_from_filename,
    mc_volume_direction_resolved,
    mc_volume_requires_direction_choice,
    normalize_mc_txt_rows,
    parse_mc_txt_file,
    validate_mc_filename,
    validate_mc_preupload_file,
    validate_mc_upload_file,
)


def test_extract_mc_loc_index_from_filename() -> None:
    from app.metrocount.mc_parse import extract_mc_loc_index_from_filename

    assert extract_mc_loc_index_from_filename("000123.txt") == "123"
    assert extract_mc_loc_index_from_filename("00004785_EB.prn") == "4785"
    assert extract_mc_loc_index_from_filename("123 NB.txt") == "123"
    assert extract_mc_loc_index_from_filename("123 SB.txt") == "123"
    assert extract_mc_loc_index_from_filename("123_NB.txt") == "123"
    assert extract_mc_loc_index_from_filename("123_SB.txt") == "123"


def test_validate_mc_filename_rules() -> None:
    assert validate_mc_filename("00004785.txt") is None
    assert validate_mc_filename("00004785-EB.prn") is None
    assert validate_mc_filename("00004785.csv") == "Filename must end in .txt or .prn"
    assert (
        validate_mc_filename("EB_00004785.txt")
        == "Filename must begin with a numeric site ID (examples: 00004785.txt, 00004785_EB.txt, 00004785-EB.prn)"
    )


def test_extract_site_movement_lane_from_filename_variants() -> None:
    assert extract_mc_site_id_from_filename("00004785_EB2.prn") == "4785"
    assert extract_mc_site_id_from_filename(" EB2.prn") is None

    assert extract_mc_movement_from_filename("00004785_EB2.prn") == "ET"
    assert extract_mc_movement_from_filename("00004785WB1.prn") == "WT"
    assert extract_mc_movement_from_filename("00004785.txt") is None

    assert extract_mc_lane_from_filename("00004785_EB2.prn") == 2
    assert extract_mc_lane_from_filename("00004785WB3.prn") == 3
    assert extract_mc_lane_from_filename("00004785_WB0.prn") is None
    assert extract_mc_lane_from_filename("00004785.prn") is None


def test_class_movement_parsing_and_fallback_resolution() -> None:
    assert _parse_class_movement_pair("nt/st") == ("NT", "ST")
    assert _parse_class_movement_pair("ET-WT") == ("ET", "WT")
    assert _parse_class_movement_pair("NT/ET") is None
    assert _parse_class_movement_pair("NT") is None

    # File movement wins and applies to both class directions.
    assert _class_direction_movements(
        file_movement="WT",
        class_movement_pair="NT/ST",
        class_movement_override="ET",
    ) == {1: "WT", 2: "WT"}

    # Explicit opposite pair is used when filename movement is absent.
    assert _class_direction_movements(
        file_movement=None,
        class_movement_pair="ET/WT",
        class_movement_override=None,
    ) == {1: "ET", 2: "WT"}

    # Legacy single-value override remains supported.
    assert _class_direction_movements(
        file_movement=None,
        class_movement_pair=None,
        class_movement_override="st",
    ) == {1: "ST", 2: "NT"}

    # Invalid inputs fall back to NT/ST default.
    assert _class_direction_movements(
        file_movement=None,
        class_movement_pair="NT/ET",
        class_movement_override="invalid",
    ) == {1: "NT", 2: "ST"}


def test_volume_row_payload_optional_channel_b() -> None:
    assert _mc_volume_row_payload(channel_b=None) is None
    assert _mc_volume_row_payload(channel_b=7) == {"channel_b": 7}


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
    assert "source_headers" not in (rows[0].get("payload") or {})
    assert rows[0]["payload"]["channel_b"] == 2
    assert "time_str" not in rows[0]["payload"]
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
    assert len(rows) == 26
    assert rows[0]["movement"] == "NT"
    assert rows[0]["types"] == ["FHWA1"]
    assert rows[0]["count_value"] == 1
    assert rows[1]["types"] == ["FHWA2"]
    assert rows[1]["count_value"] == 0
    assert rows[0]["entry_name"] == "S"
    assert rows[0]["exit_name"] == "N"
    assert rows[0]["lane"] == 1
    assert rows[-1]["lane"] == 2
    assert rows[-1]["types"] == ["FHWA13"]
    assert rows[-1]["count_value"] == 3
    assert parsed.get("header_lines_raw")
    assert parsed["header_lines_raw"][0].startswith("*BEGIN")
    assert parsed.get("footer_lines_raw") == []
    assert isinstance(parsed.get("raw_text"), str)


def test_class_all_zero_interval_normalizes_zero_count_rows(tmp_path) -> None:
    path = tmp_path / "class-all-zero.txt"
    counts = " ".join(["0000"] * 13)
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
    assert len(rows) == 13
    assert all(row["count_value"] == 0 for row in rows)
    assert all(row["interval_start"] == parsed["rows"][0]["interval_start"] for row in rows)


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

    result = build_mc_process_result(path, class_movement_override="ST")
    assert result is not None
    assert result["kind"] == "volume"
    assert result["row_count"] == 1
    assert result["rows"][0]["count_value"] == 1
    assert result["rows"][0]["movement"] == "ST"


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


def test_volume_without_direction_bound_requires_user_choice(tmp_path) -> None:
    path = tmp_path / "00055001.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [55001.VOL] MAIN ST",
                "Input A: 4 - , A trigger first. - Lane= 1, Added to totals. (/2.000)",
                "Input B: 0 - Unused or unknown. - Lane= 0, Added to totals. (/2.000)",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00, 5, 0",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert mc_volume_requires_direction_choice(parsed, original_filename=path.name) is True
    assert normalize_mc_txt_rows(parsed) == []
    rows = normalize_mc_txt_rows(parsed, class_movement_override="ST")
    assert rows[0]["movement"] == "ST"


def test_volume_with_direction_bound_does_not_require_user_choice(tmp_path) -> None:
    path = tmp_path / "00055002.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [55002.VOL] MAIN ST",
                "Input A: 3 - South bound, A trigger first. - Lane= 1, Added to totals. (/2.000)",
                "Input B: 0 - Unused or unknown. - Lane= 0, Added to totals. (/2.000)",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00, 5, 0",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert mc_volume_requires_direction_choice(parsed, original_filename=path.name) is False
    rows = normalize_mc_txt_rows(parsed)
    assert rows[0]["movement"] == "ST"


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
    by_dir = {row["lane"]: row["movement"] for row in result["rows"]}
    assert by_dir[1] == "ET"
    assert by_dir[2] == "WT"
    assert all(row["lane"] in (1, 2) for row in result["rows"])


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
    by_dir = {row["lane"]: row["movement"] for row in result["rows"]}
    assert by_dir[1] == "ST"
    assert by_dir[2] == "NT"
    assert all(row["lane"] in (1, 2) for row in result["rows"])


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
    assert "source_headers" not in (rows[0].get("payload") or {})
    assert "payload" not in rows[0] or rows[0].get("payload") is None
    assert parsed.get("header_lines_raw")
    assert parsed["header_lines_raw"][0].startswith("040.ew.sa.pd")
    assert parsed.get("footer_lines_raw") == []
    assert isinstance(parsed.get("raw_text"), str)


def _numeric_site_two_tube_prn_lines() -> list[str]:
    return [
        "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
        "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
        "'Sample PRN Site     '                    '",
        "01 01        0001",
        "00 00",
        "00 00",
        "01 01 0 2400 0001",
        "01 01 0 0015 0000",
    ]


def test_numeric_site_prn_volume_parses_header_and_zero_rows(tmp_path) -> None:
    path = tmp_path / "311000099.prn"
    path.write_text("\n".join(_numeric_site_two_tube_prn_lines()), encoding="utf-8")

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="311000099.prn")
    assert kind == "volume"
    assert errors == []

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "volume"
    assert parsed.get("format") == "two_tube"
    assert parsed.get("site_name") == "Sample PRN Site"
    assert len(parsed.get("rows", [])) == 2
    assert parsed["rows"][0]["lane_1"] == 1
    assert parsed["rows"][0]["lane_2"] == 0
    assert parsed["rows"][1]["lane_1"] == 0
    assert parsed["rows"][1]["lane_2"] == 0


def test_two_tube_prn_preupload_only_checks_file_type(tmp_path) -> None:
    path = tmp_path / "311000099.prn"
    path.write_text("\n".join(_numeric_site_two_tube_prn_lines()), encoding="utf-8")

    errors, kind = validate_mc_preupload_file(path, original_filename="311000099.prn")
    assert kind == "volume"
    assert errors == []


def test_two_tube_prn_preupload_accepts_negative_counts(tmp_path) -> None:
    lines = _numeric_site_two_tube_prn_lines()
    lines[-1] = "01 01 0 0015 -0020"
    path = tmp_path / "311000099.prn"
    path.write_text("\n".join(lines), encoding="utf-8")

    errors, kind = validate_mc_preupload_file(path, original_filename="311000099.prn")
    assert kind == "volume"
    assert errors == []

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["rows"][-1]["lane_1"] == -20

    normalized = normalize_mc_txt_rows(
        {
            **parsed,
            "kind": "volume",
            "source_file": "311000099.prn",
            "movement": "NT",
        },
    )
    negative_rows = [row for row in normalized if (row.get("count_value") or 0) < 0]
    assert len(negative_rows) == 1
    assert negative_rows[0]["count_value"] == -20


def test_two_tube_prn_postupload_rejects_non_numeric_counts(tmp_path) -> None:
    lines = _numeric_site_two_tube_prn_lines()
    lines[-1] = "01 01 0 0015 ABCD"
    path = tmp_path / "311000099.prn"
    path.write_text("\n".join(lines), encoding="utf-8")

    pre_errors, kind = validate_mc_preupload_file(path, original_filename="311000099.prn")
    assert kind == "volume"
    assert pre_errors == []

    errors, _, upload_kind = validate_mc_upload_file(path, original_filename="311000099.prn")
    assert upload_kind == "volume"
    assert any("non-numeric" in err.lower() for err in errors)


def test_numeric_site_prn_full_sample_detects_volume_and_parses_rows(tmp_path) -> None:
    path = tmp_path / "311000099.prn"
    path.write_text(
        "\n".join(
            [
                "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
                "'Lincoln Parish      '                    '",
                "01 01        0001",
                "00 00",
                "00 00",
                "01 01 0 2400 0001",
                "01 01 0 0015 0000",
                "01 01 0 0030 0003",
                "01 01 0 0045 0001",
                "01 01 0 0100 0001",
                "01 01 0 0115 0000",
                "01 01 0 0130 0000",
            ]
        ),
        encoding="utf-8",
    )

    assert detect_mc_txt_kind(path) == "volume"
    pre_errors, pre_kind = validate_mc_preupload_file(path, original_filename="311000099.prn")
    assert pre_kind == "volume"
    assert pre_errors == []

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "volume"
    assert parsed.get("format") == "two_tube"
    assert len(parsed.get("rows", [])) == 7
    assert mc_volume_requires_direction_choice(parsed, original_filename="311000099.prn") is True

    result = build_mc_process_result(path, class_movement_override="NT")
    assert result is not None
    assert result["kind"] == "volume"
    assert result["row_count"] == 14


def test_two_tube_prn_preupload_passes_header_only_without_data_rows(tmp_path) -> None:
    path = tmp_path / "311000099.prn"
    path.write_text(
        "\n".join(_numeric_site_two_tube_prn_lines()[:3]),
        encoding="utf-8",
    )

    errors, kind = validate_mc_preupload_file(path, original_filename="311000099.prn")
    assert kind == "volume"
    assert errors == []


def test_volume_txt_preupload_ignores_missing_mc_header(tmp_path) -> None:
    path = tmp_path / "70001NB.txt"
    path.write_text(
        "\n".join(
            [
                "Event List Report",
                "Site: [70001.VOL] TEST RD",
                "Survey Duration: 00:00 Tuesday, November 18, 2025 to 00:00 Wednesday, November 19, 2025",
                "Input A: 1 - North bound - Lane= 1",
                "Input B: 2 - South bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2025-11-18,00:00,10,5",
                "2025-11-18,01:00,12,6",
            ]
        ),
        encoding="utf-8",
    )

    errors, kind = validate_mc_preupload_file(path, original_filename="70001NB.txt")
    assert kind == "volume"
    assert "Missing MetroCount Traffic Executive header" not in errors


def test_volume_prn_upload_skips_volume_txt_header_validation(tmp_path) -> None:
    path = tmp_path / "upload.txt"
    path.write_text(
        "\n".join(
            [
                "Site: [70001.VOL] TEST RD",
                "Survey Duration: 00:00 Tuesday, November 18, 2025 to 00:00 Wednesday, November 19, 2025",
                "Input A: 1 - North bound - Lane= 1",
                "Input B: 2 - South bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2025-11-18,00:00,10,5",
                "2025-11-18,01:00,12,6",
            ]
        ),
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="70001NB.prn")
    assert kind == "volume"
    assert "Missing Event List Report header" not in errors
    assert "Missing Site header" not in errors
    assert "Missing Input A line" not in errors
    assert "Unable to parse volume data rows" not in errors


def test_volume_prn_preupload_skips_volume_txt_header_validation(tmp_path) -> None:
    path = tmp_path / "upload.txt"
    path.write_text(
        "\n".join(
            [
                "Site: [70001.VOL] TEST RD",
                "Column Legend: Date,Time,A,B",
                "2025-11-18,00:00,10,5",
            ]
        ),
        encoding="utf-8",
    )

    errors, kind = validate_mc_preupload_file(path, original_filename="70001NB.prn")
    assert kind == "volume"
    assert "Missing Event List Report header" not in errors
    assert "Missing Site header" not in errors
    assert "Missing Input A line" not in errors


def test_volume_txt_still_requires_event_list_report_header(tmp_path) -> None:
    path = tmp_path / "70001NB.txt"
    path.write_text(
        "\n".join(
            [
                "Site: [70001.VOL] TEST RD",
                "Input A: 1 - North bound - Lane= 1",
                "Input B: 2 - South bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2025-11-18,00:00,10,5",
            ]
        ),
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="70001NB.txt")
    assert kind == "volume"
    assert "Missing Event List Report header" in errors


def test_two_tube_prn_end_time_semantics_offsets_first_row_by_interval(tmp_path) -> None:
    path = tmp_path / "040_offset.prn"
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
    assert parsed.get("time_semantics") == "end_time"
    assert parsed.get("detected_time_semantics") == "end_time"
    rows = parsed.get("rows", [])
    assert rows[0]["interval_start"].strftime("%m%d%y %H:%M") == "102725 00:00"
    assert rows[1]["interval_start"].strftime("%m%d%y %H:%M") == "102725 01:00"


def test_two_tube_prn_always_maps_end_time_rows_to_interval_start(tmp_path) -> None:
    path = tmp_path / "311000099_start.prn"
    path.write_text(
        "\n".join(
            [
                "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
                "'Lincoln Parish      '                    '",
                "01 01        0001",
                "00 00",
                "00 00",
                "01 01 0 2400 0001",
                "01 01 0 0015 0000",
                "01 01 0 0030 0003",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed.get("time_semantics") == "start_time"
    assert parsed.get("detected_time_semantics") == "start_time"
    rows = parsed.get("rows", [])
    assert rows[0]["interval_start"].strftime("%m%d%y %H:%M") == "081225 00:00"
    assert rows[1]["interval_start"].strftime("%m%d%y %H:%M") == "081225 00:15"
    assert rows[2]["interval_start"].strftime("%m%d%y %H:%M") == "081225 00:30"


def test_detect_prn_time_semantics_uses_last_row_end_slot() -> None:
    assert _prn_last_start_slot_hhmm(60) == "2300"
    assert _prn_last_start_slot_hhmm(15) == "2345"
    assert _detect_prn_time_semantics(None, "0100", "2400", interval_minutes=60) == "end_time"
    assert _detect_prn_time_semantics(None, "2400", "2300", interval_minutes=60) == "start_time"
    assert _detect_prn_time_semantics(None, "2400", "2345", interval_minutes=15) == "start_time"
    assert _detect_prn_time_semantics(None, "2400", "0030", interval_minutes=15) == "start_time"
    assert _detect_prn_time_semantics(None, "0015", "0030", interval_minutes=15) == "end_time"


def test_two_tube_prn_starting_on_0015_uses_end_time_semantics(tmp_path) -> None:
    path = tmp_path / "0015_start.prn"
    path.write_text(
        "\n".join(
            [
                "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
                "'Lincoln Parish      '                    '",
                "01 01        0001",
                "00 00",
                "00 00",
                "01 01 0 0015 0000",
                "01 01 0 0030 0003",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed.get("time_semantics") == "end_time"
    assert parsed.get("detected_time_semantics") == "end_time"
    rows = parsed.get("rows", [])
    assert rows[0]["interval_start"].strftime("%m%d%y %H:%M") == "081225 00:00"
    assert rows[1]["interval_start"].strftime("%m%d%y %H:%M") == "081225 00:15"


def test_two_tube_prn_multi_day_header_avoids_false_duplicate_timestamps(tmp_path) -> None:
    path = tmp_path / "multi_day.prn"
    path.write_text(
        "\n".join(
            [
                "311000099    311000099    01 0000 081225 2345 081325 0015 00 1 100    192  000",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
                "'Lincoln Parish      '                    '",
                "01 01        0001",
                "00 00",
                "00 00",
                "01 01 0 2345 0002",
                "01 01 0 2400 0001",
                "01 01 0 0015 0000",
                "01 01 0 0030 0003",
            ]
        ),
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="multi_day.prn")
    assert kind == "volume"
    assert errors == []
    assert not any("duplicate timestamp" in warning.lower() for warning in warnings)

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    rows = parsed.get("rows", [])
    starts = [row["interval_start"] for row in rows]
    assert len(starts) == len(set(starts))
    assert rows[-1]["interval_start"].strftime("%m%d%y %H:%M") == "081325 00:15"


def test_single_lane_prn_volume_parses_mode_one_rows(tmp_path) -> None:
    """PRN volume files with one direction column use lane mode 1 instead of 0/2."""
    path = tmp_path / "403186NB.prn"
    path.write_text(
        "\n".join(
            [
                "186.NB.IA.PD VS7714HZ0000 01 0000 033026 2400 033026 0060 02 1 100    30   210",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 10000000",
                "'                    '                    'SCHANTZ RD",
                "01 01        0001",
                "00 00",
                "00 00",
                "01 01 1 0100 0000",
                "01 01 1 0200 0000",
                "01 01 1 0300 0000",
                "01 01 1 0400 0000",
            ]
        ),
        encoding="utf-8",
    )

    assert detect_mc_txt_kind(path) == "volume"
    pre_errors, pre_kind = validate_mc_preupload_file(path, original_filename="403186NB.prn")
    assert pre_kind == "volume"
    assert pre_errors == []

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "volume"
    assert parsed.get("format") == "two_tube"
    assert len(parsed.get("rows", [])) == 4
    assert parsed["rows"][0]["lane_1"] == 0
    assert parsed["rows"][0]["lane_2"] == 0

    result = build_mc_process_result(path)
    assert result is not None
    assert result["kind"] == "volume"
    assert result["row_count"] == 8

    normalized = normalize_mc_txt_rows({**parsed, "source_file": "403186NB.prn"})
    assert normalized[0]["movement"] == "NT"
    assert normalized[0]["count_value"] == 0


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


def test_class_swapped_header_columns_map_counts_to_header_labels(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    counts = " ".join(
        [
            "0000",
            "0000",
            "0000",
            "0000",
            "0007",
            "0000",
            "0000",
            "0000",
            "0000",
            "0000",
            "0000",
            "0000",
            "0000",
        ]
    )
    path.write_text(
        "\n".join(
            [
                "*BEGIN 66 01 00004785 0060 0 5.5 0 2",
                "*CLASS         01   02   03   05   04   06   07   08   09   10   11   12   13",
                f"251119 0100 1 {counts}",
                "*END 66 01 00004785 0060 0 5.5 0 2",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["class_column_labels"] == [1, 2, 3, 5, 4, 6, 7, 8, 9, 10, 11, 12, 13]

    rows = normalize_mc_txt_rows(parsed)
    fhwa4 = next(row for row in rows if row["types"] == ["FHWA4"])
    fhwa5 = next(row for row in rows if row["types"] == ["FHWA5"])
    assert fhwa4["count_value"] == 7
    assert fhwa5["count_value"] == 0


def test_mc_volume_direction_resolved_with_override(tmp_path) -> None:
    path = tmp_path / "000328386.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Input A: 1 - A - Lane= 1",
                "Input B: 2 - B - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00,5,2",
            ]
        ),
        encoding="utf-8",
    )

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert mc_volume_requires_direction_choice(parsed) is True
    assert mc_volume_direction_resolved(parsed) is False
    assert mc_volume_direction_resolved(parsed, movement_override="NT") is True
    assert mc_volume_direction_resolved(parsed, movement_override="invalid") is False


def test_build_mc_process_result_returns_none_for_unknown_file(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    path.write_text("not a metrocount file", encoding="utf-8")

    assert build_mc_process_result(path) is None


def _class_prn_counts(*values: int) -> str:
    padded = list(values) + [0] * (13 - len(values))
    return " ".join(f"{value:04d}" for value in padded[:13])


def _class_prn_lines(*, site: str = "000000032333", lane_code: str = "3", date: str = "111725") -> list[str]:
    header = [
        f"{site} {site} 01 0100 {date} 2400 {date} 0060 02 1 100    24   200",
        "0000 0000 0000 0000 0000 0000 0000 0000 0000 30000000",
        "'                    '                    '",
        "02 13        0001 0002 0003 0004 0005 0006 0007 0008 0009 0010 0011 0012 0013",
        "01 01        0001",
        "00 00",
    ]
    counts_0100 = _class_prn_counts(0, 5)
    counts_0700 = _class_prn_counts(1, 256, 44, 2, 7, 0, 0, 1)
    rows = []
    for hour in range(1, 25):
        hhmm = f"{hour:02d}00"
        if hhmm == "0100":
            counts = counts_0100
        elif hhmm == "0700":
            counts = counts_0700
        else:
            counts = _class_prn_counts()
        rows.append(f"01 01 {lane_code} {hhmm} {counts}")
    return header + rows


def test_class_prn_type3_detects_as_class_not_volume(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text("\n".join(_class_prn_lines(lane_code="3")), encoding="utf-8")

    assert detect_mc_txt_kind(path) == "class"
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "class"
    assert parsed.get("format") == "class_prn"
    assert parsed.get("class_column_labels") == list(range(1, 14))
    assert len(parsed.get("rows") or []) == 24

    seven_am = next(row for row in parsed["rows"] if row.get("time_str") == "0700")
    assert seven_am["class_counts"] == [1, 256, 44, 2, 7, 0, 0, 1, 0, 0, 0, 0, 0]
    assert sum(seven_am["class_counts"]) == 311
    # End-of-interval clocks (last row 2400) match class TXT: 0700 -> 06:00.
    assert seven_am["interval_start"].strftime("%Y-%m-%d %H:%M") == "2025-11-17 06:00"
    first = parsed["rows"][0]
    assert first["time_str"] == "0100"
    assert first["interval_start"].strftime("%Y-%m-%d %H:%M") == "2025-11-17 00:00"


def test_class_prn_normalizes_like_class_txt_with_filename_movement(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text("\n".join(_class_prn_lines(lane_code="3")), encoding="utf-8")

    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    rows = normalize_mc_txt_rows({**parsed, "source_file": "32333W2.PRN"})
    assert len(rows) == 24 * 13
    assert extract_mc_movement_from_filename("32333W2.PRN") == "WT"
    assert extract_mc_lane_from_filename("32333W2.PRN") == 2
    assert all(row["movement"] == "WT" for row in rows)
    assert all(row["lane"] == 2 for row in rows)
    assert {row["types"][0] for row in rows} == {f"FHWA{n}" for n in range(1, 14)}

    seven_am = [
        row
        for row in rows
        if row["interval_start"].strftime("%H:%M") == "06:00"
    ]
    assert len(seven_am) == 13
    by_class = {row["types"][0]: row["count_value"] for row in seven_am}
    assert by_class["FHWA1"] == 1
    assert by_class["FHWA2"] == 256
    assert by_class["FHWA3"] == 44
    assert by_class["FHWA8"] == 1
    assert sum(by_class.values()) == 311


def test_class_prn_lane_code_1_and_0_still_class(tmp_path) -> None:
    for lane_code, filename in (("1", "11394E1.PRN"), ("0", "19284N.PRN")):
        path = tmp_path / filename
        path.write_text("\n".join(_class_prn_lines(lane_code=lane_code)), encoding="utf-8")
        assert detect_mc_txt_kind(path) == "class"
        parsed = parse_mc_txt_file(path)
        assert parsed is not None
        assert parsed["kind"] == "class"
        assert parsed.get("format") == "class_prn"


def test_class_prn_preupload_and_process_succeed(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text("\n".join(_class_prn_lines(lane_code="3")), encoding="utf-8")

    pre_errors, pre_kind = validate_mc_preupload_file(path, original_filename="32333W2.PRN")
    assert pre_kind == "class"
    assert pre_errors == []

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert errors == []
    assert not any("must begin with *BEGIN" in warning for warning in warnings)
    assert not any("missing *CLASS" in warning.lower() for warning in warnings)
    assert not any("Missing direction" in warning for warning in warnings)

    result = build_mc_process_result(path)
    assert result is not None
    assert result["kind"] == "class"
    assert result["row_count"] == 24 * 13
    assert result["rows"][0]["types"] == ["FHWA1"]
    assert result["rows"][0]["movement"] == "WT"
    assert result["rows"][0]["lane"] == 2


def test_real_penndot_class_prn_sample_parses_when_present() -> None:
    from pathlib import Path

    sample = Path(
        r"C:\Users\nds-25217\Downloads\Sample Files_PennDOT\Sample Files_PennDOT"
        r"\CLASS Study\32333 (Criss - Cross)\Final Deliverable\32333W2.PRN"
    )
    if not sample.exists():
        return

    assert detect_mc_txt_kind(sample) == "class"
    pre_errors, pre_kind = validate_mc_preupload_file(sample, original_filename="32333W2.PRN")
    assert pre_kind == "class"
    assert pre_errors == []
    parsed = parse_mc_txt_file(sample)
    assert parsed is not None
    assert parsed["kind"] == "class"
    assert len(parsed["rows"]) == 24
    seven_am = next(row for row in parsed["rows"] if row.get("time_str") == "0700")
    assert seven_am["class_counts"][1] == 256
    assert seven_am["class_counts"][2] == 44
    assert sum(seven_am["class_counts"]) == 311
    rows = normalize_mc_txt_rows({**parsed, "source_file": "32333W2.PRN"})
    assert len(rows) == 24 * 13
    assert rows[0]["movement"] == "WT"


def test_volume_prn_with_two_bins_is_not_class(tmp_path) -> None:
    path = tmp_path / "00018040.prn"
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

    assert detect_mc_txt_kind(path) == "volume"
    parsed = parse_mc_txt_file(path)
    assert parsed is not None
    assert parsed["kind"] == "volume"
    assert parsed.get("format") == "two_tube"
