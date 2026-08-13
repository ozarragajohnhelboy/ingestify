"""Class PRN (Peek 13-bin) detection, validation, and parse edge cases."""
from __future__ import annotations

from app.metrocount.mc_parse import (
    _extract_class_prn_header_tokens,
    _is_two_tube_volume_file,
    _looks_like_class_prn,
    _parse_class_prn_row_line,
    detect_mc_txt_kind,
    parse_mc_class_prn_file,
    parse_mc_txt_file,
    validate_mc_preupload_file,
    validate_mc_upload_file,
)

_ZERO = " ".join(["0000"] * 13)
_BIN_HEADER = "02 13        0001 0002 0003 0004 0005 0006 0007 0008 0009 0010 0011 0012 0013"


def _site_header(site: str = "000000032333", date: str = "111725") -> str:
    return f"{site} {site} 01 0100 {date} 2400 {date} 0060 02 1 100    24   200"


def _class_prn_lines(
    *,
    site: str = "000000032333",
    date: str = "111725",
    hours: list[tuple[str, str]] | None = None,
    include_bin_header: bool = True,
    include_site_header: bool = True,
    site_name: str | None = None,
    extra_rows: list[str] | None = None,
) -> list[str]:
    lines: list[str] = []
    if include_site_header:
        lines.append(_site_header(site, date))
        lines.append("0000 0000 0000 0000 0000 0000 0000 0000 0000 30000000")
        name = site_name if site_name is not None else "                    "
        lines.append(f"'{name}'                    '")
    if include_bin_header:
        lines.append(_BIN_HEADER)
        lines.append("01 01        0001")
        lines.append("00 00")
    if hours is None:
        hours = [("0100", _ZERO), ("0200", _ZERO)]
    for hhmm, counts in hours:
        lines.append(f"01 01 3 {hhmm} {counts}")
    if extra_rows:
        lines.extend(extra_rows)
    return lines


def test_looks_like_class_prn_from_bin_header_or_data_rows() -> None:
    header_only = [_site_header(), _BIN_HEADER]
    assert _looks_like_class_prn(header_only) is True
    assert _extract_class_prn_header_tokens(header_only) == [
        f"{n:04d}" for n in range(1, 14)
    ]

    data_only = [f"01 01 3 0100 {_ZERO}"]
    assert _extract_class_prn_header_tokens(data_only) is None
    assert _looks_like_class_prn(data_only) is True
    parsed_row = _parse_class_prn_row_line(data_only[0])
    assert parsed_row is not None
    assert parsed_row[0] == "0100"
    assert parsed_row[1] == "3"
    assert len(parsed_row[2]) == 13


def test_parse_class_prn_row_rejects_volume_and_short_rows() -> None:
    assert _parse_class_prn_row_line("01 01 2 0100 0001 0001") is None
    assert _parse_class_prn_row_line("01 01 0 0100 0001") is None
    assert _parse_class_prn_row_line(_BIN_HEADER) is None
    assert _parse_class_prn_row_line("") is None


def test_class_prn_parser_returns_none_for_empty_and_class_txt(tmp_path) -> None:
    empty = tmp_path / "32333W2.PRN"
    empty.write_text("", encoding="utf-8")
    assert parse_mc_class_prn_file(empty) is None
    assert detect_mc_txt_kind(empty) is None

    missing = tmp_path / "missing.PRN"
    assert parse_mc_class_prn_file(missing) is None

    class_txt = tmp_path / "00032333.txt"
    class_txt.write_text(
        "\n".join(
            [
                "*BEGIN 66 01 00032333 0060 0 5.5 0 2",
                "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13",
                f"251117 0100 1 {_ZERO}",
            ]
        ),
        encoding="utf-8",
    )
    assert parse_mc_class_prn_file(class_txt) is None
    assert parse_mc_txt_file(class_txt) is not None
    assert detect_mc_txt_kind(class_txt) == "class"


def test_class_prn_quoted_site_name_and_footer(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(
            _class_prn_lines(site_name="PennDOT Class Site", extra_rows=["trailer note"])
        ),
        encoding="utf-8",
    )
    parsed = parse_mc_class_prn_file(path)
    assert parsed is not None
    assert parsed["site_name"] == "PennDOT Class Site"
    assert parsed["format"] == "class_prn"
    assert any("trailer note" in line for line in parsed.get("footer_lines_raw") or [])


def test_class_prn_header_only_preupload_reports_no_data_rows(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(
            [
                _site_header(),
                "0000 0000 0000 0000 0000 0000 0000 0000 0000 30000000",
                _BIN_HEADER,
            ]
        ),
        encoding="utf-8",
    )
    assert detect_mc_txt_kind(path) == "class"
    assert parse_mc_txt_file(path) is None
    errors, kind = validate_mc_preupload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert any("no data rows" in err.lower() for err in errors)


def test_class_prn_invalid_bin_labels_and_missing_header_postupload(tmp_path) -> None:
    bad_header = "02 13        0001 0002 0003 0004 0005 0006 0007 0008 0009 0010 0011 0012 0014"
    path = tmp_path / "32333W2.PRN"
    lines = _class_prn_lines()
    lines = [bad_header if line == _BIN_HEADER else line for line in lines]
    path.write_text("\n".join(lines), encoding="utf-8")
    errors, _, kind = validate_mc_upload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert any("01-13" in err or "13 columns" in err for err in errors)

    missing = tmp_path / "32333E1.PRN"
    missing.write_text(
        "\n".join(_class_prn_lines(include_bin_header=False)),
        encoding="utf-8",
    )
    miss_errors, _, miss_kind = validate_mc_upload_file(
        missing, original_filename="32333E1.PRN"
    )
    assert miss_kind == "class"
    assert any("13-bin classification header" in err for err in miss_errors)
    pre_errors, pre_kind = validate_mc_preupload_file(missing, original_filename="32333E1.PRN")
    assert pre_kind == "class"
    assert any("13-bin classification header" in err for err in pre_errors)


def test_class_prn_parser_skips_blank_lines(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n\n".join(_class_prn_lines()) + "\n\n",
        encoding="utf-8",
    )
    parsed = parse_mc_class_prn_file(path)
    assert parsed is not None
    assert len(parsed["rows"]) == 2


def test_class_prn_site_id_mismatch_and_invalid_time(tmp_path) -> None:
    path = tmp_path / "99999W2.PRN"
    path.write_text(
        "\n".join(
            _class_prn_lines(
                hours=[("2561", _ZERO), ("0100", _ZERO)],
            )
        ),
        encoding="utf-8",
    )
    errors, warnings, kind = validate_mc_upload_file(path, original_filename="99999W2.PRN")
    assert kind == "class"
    assert any("does not match filename site ID" in err for err in errors)
    assert any("class PRN row" in err for err in errors)


def test_class_prn_malformed_counts_and_duplicates(tmp_path) -> None:
    bad_counts = "0000 ABCD 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000"
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(
            _class_prn_lines(
                hours=[("0100", _ZERO), ("0100", _ZERO)],
                extra_rows=[f"01 01 3 0300 {bad_counts}"],
            )
        ),
        encoding="utf-8",
    )
    errors, warnings, kind = validate_mc_upload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert any("Duplicate class PRN row" in err for err in errors)
    assert any("Non-numeric class counts" in err for err in errors)


def test_class_prn_gap_and_high_hourly_total(tmp_path) -> None:
    high = " ".join(["5001"] + ["0000"] * 12)
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(
            _class_prn_lines(
                hours=[("0100", high), ("0300", _ZERO)],
            )
        ),
        encoding="utf-8",
    )
    errors, warnings, kind = validate_mc_upload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert errors == []
    assert any("Gap " in warning for warning in warnings)
    assert any("High hourly total" in warning for warning in warnings)


def test_class_prn_invalid_header_date_cannot_parse_rows(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(_class_prn_lines(date="999999")),
        encoding="utf-8",
    )
    assert detect_mc_txt_kind(path) == "class"
    assert parse_mc_class_prn_file(path) is None
    errors, warnings, kind = validate_mc_upload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert any("Unable to parse class PRN rows" in warning for warning in warnings)


def test_two_tube_volume_helper_excludes_class_prn(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text("\n".join(_class_prn_lines()), encoding="utf-8")
    parsed = parse_mc_txt_file(path)
    assert _is_two_tube_volume_file(path) is False
    assert _is_two_tube_volume_file(path, parsed=parsed) is False
    assert _is_two_tube_volume_file(path, parsed={"kind": "class"}) is False
    assert _is_two_tube_volume_file(path, parsed={"format": "class_prn"}) is False
    assert _is_two_tube_volume_file(path, parsed={"format": "two_tube"}) is True

    empty = tmp_path / "empty.prn"
    empty.write_text("", encoding="utf-8")
    assert _is_two_tube_volume_file(empty) is False


def test_class_prn_non_hourly_time_is_postupload_error(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(_class_prn_lines(hours=[("0115", _ZERO), ("0200", _ZERO)])),
        encoding="utf-8",
    )
    errors, _, kind = validate_mc_upload_file(path, original_filename="32333W2.PRN")
    assert kind == "class"
    assert any("hourly HH00 or 2400" in err for err in errors)


def test_class_prn_start_time_semantics_when_last_row_is_2300(tmp_path) -> None:
    path = tmp_path / "32333W2.PRN"
    path.write_text(
        "\n".join(_class_prn_lines(hours=[("0100", _ZERO), ("2300", _ZERO)])),
        encoding="utf-8",
    )
    parsed = parse_mc_class_prn_file(path)
    assert parsed is not None
    assert parsed.get("time_semantics") == "start_time"
    assert parsed["rows"][0]["interval_start"].strftime("%H:%M") == "01:00"
    assert parsed["rows"][-1]["interval_start"].strftime("%H:%M") == "23:00"
