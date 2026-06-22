from __future__ import annotations

from app.processors.metrocount import detect_mc_txt_kind, validate_mc_filename, validate_mc_upload_file


def test_detect_kind_from_class_sentinel(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    path.write_text(
        "\n".join(
            [
                "*BEGIN 66 01 00004785 0060 0 5.5 0 2",
                "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13",
                "250504 0000 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
                "250504 0000 2 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0001",
                "*END 66 01 00004785 0060 0 5.5 0 2",
            ]
        ),
        encoding="utf-8",
    )

    assert detect_mc_txt_kind(path) == "class"


def test_validate_class_upload_ok(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    path.write_text(
        "\n".join(
            [
                "*BEGIN 66 01 00004785 0060 0 5.5 0 2",
                "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13",
                "250504 0000 1 0001 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000",
                "250504 0000 2 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0001",
                "*END 66 01 00004785 0060 0 5.5 0 2",
            ]
        ),
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="00004785.txt")
    assert kind == "class"
    assert errors == []
    assert isinstance(warnings, list)


def test_validate_volume_upload_ok(tmp_path) -> None:
    path = tmp_path / "000328386.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Survey Duration: 00:00 Monday, May 04, 2026 to 02:00 Monday, May 04, 2026",
                "Input A: 1 - North Bound - Lane= 1",
                "Input B: 2 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00,5,2",
                "2026-05-04,01:00,7,1",
                "2026-05-04,02:00,3,0",
                "In profile: Events = 15.00 / 15.00 (100.00%)",
            ]
        ),
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="000328386.txt")
    assert kind == "volume"
    assert errors == []
    assert isinstance(warnings, list)


def test_validate_volume_upload_allows_missing_optional_metadata(tmp_path) -> None:
    path = tmp_path / "000328386.txt"
    path.write_text(
        "\n".join(
            [
                "MetroCount Traffic Executive",
                "Event List Report",
                "Site: [328386.VOL] NETTOR ST",
                "Input A: 1 - North Bound - Lane= 1",
                "Input B: 2 - South Bound - Lane= 1",
                "Column Legend: Date,Time,A,B",
                "2026-05-04,00:00,5,2",
                "2026-05-04,01:00,7,1",
                "In profile: Events = 999.00 / 999.00 (100.00%)",
            ]
        ),
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="000328386.txt")
    assert kind == "volume"
    assert errors == []
    assert "Volume file missing parseable Survey Duration" in warnings
    assert "Volume footer event total does not match computed channel A sum" not in warnings


def test_validate_filename_numeric_rule() -> None:
    assert validate_mc_filename("00004785.txt") is None
    assert validate_mc_filename("00004785.prn") is None
    assert validate_mc_filename("403186NB.prn") is None
    assert validate_mc_filename("00038275 E.txt") is None
    assert validate_mc_filename("00038275 W.txt") is None
    assert validate_mc_filename("metrocount.txt") is not None


def test_validate_two_tube_full_day_has_no_false_midnight_gap(tmp_path) -> None:
    from tests.processors.metrocount.generate_mc_test_files import _build_prn_file

    path = tmp_path / "00018040.prn"
    path.write_text(_build_prn_file("040", "102725"), encoding="utf-8")

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="00018040.prn")
    assert kind == "volume"
    assert errors == []
    gap_warnings = [w for w in warnings if "Gap " in w or "Missing " in w and "hourly" in w.lower()]
    assert gap_warnings == []


def test_validate_two_tube_volume_upload_ok(tmp_path) -> None:
    path = tmp_path / "00038275.prn"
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

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="00038275.prn")
    assert kind == "volume"
    assert errors == []
    assert isinstance(warnings, list)


def test_detect_two_tube_volume_from_loose_header_pattern(tmp_path) -> None:
    path = tmp_path / "00038275.prn"
    path.write_text(
        "\n".join(
            [
                "040.ew.sa.pd va39xmfx0000 01 0000 102725 2400 102725 0060 02 2 100    54   210",
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 24000000",
            ]
        ),
        encoding="utf-8",
    )

    assert detect_mc_txt_kind(path) == "volume"


def test_validate_rejects_unknown_txt_format(tmp_path) -> None:
    path = tmp_path / "00004785.txt"
    path.write_text(
        "just some text that is not metrocount class or volume",
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="00004785.txt")
    assert kind is None
    assert "Unknown MetroCount TXT format" in errors
    assert warnings == []


def test_validate_rejects_unknown_prn_format(tmp_path) -> None:
    path = tmp_path / "00004785.prn"
    path.write_text(
        "nonsense prn payload without metrocount structure",
        encoding="utf-8",
    )

    errors, warnings, kind = validate_mc_upload_file(path, original_filename="00004785.prn")
    assert kind is None
    assert "Unknown MetroCount TXT format" in errors
    assert warnings == []

