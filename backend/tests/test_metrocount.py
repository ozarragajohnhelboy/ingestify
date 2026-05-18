from __future__ import annotations

from app.processors.metrocount import build_mc_process_result, detect_mc_txt_kind, normalize_mc_txt_rows, parse_mc_txt_file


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
    assert rows[0]["entry_name"] == "NETTOR ST"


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
    assert rows[0]["movement"] is None
    assert rows[0]["types"] == ["FHWA1"]
    assert rows[0]["count_value"] == 1
    assert rows[0]["entry_name"] is None
    assert rows[0]["exit_name"] is None
    assert rows[-1]["types"] == ["FHWA13"]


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
