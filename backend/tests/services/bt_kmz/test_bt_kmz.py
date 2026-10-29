"""KMZ/KML parser + path classification for All Flow pin source."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest

from app.bt.bt_kmz import (
    atr_loc_index,
    atr_placemarks,
    extract_loc_code_from_placemark_label,
    infer_study_type,
    parse_kmz_or_kml_bytes,
    tmc_placemarks,
)
from app.bt.bt_paths import classify_bt_plot_path, is_bt_kmz_path

SAMPLE_CANDIDATES = [
    Path(r"c:\Users\nds-26006\Downloads\test 1\Sample Deliverable\26-450017"),
    Path("/mnt/c/Users/nds-26006/Downloads/test 1/Sample Deliverable/26-450017"),
]
SAMPLE_DIR = next((p for p in SAMPLE_CANDIDATES if p.is_dir()), SAMPLE_CANDIDATES[0])
SAMPLE_HOUSTON = SAMPLE_DIR / "26-450017, 26-450017_Houston, TX_Map V1.0.kmz"
SAMPLE_TMC_ONLY = SAMPLE_DIR / "26-450017 TMC Google Map.kmz"


def _make_kmz(kml: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("doc.kml", kml)
    return buf.getvalue()


SAMPLE_KML = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Folder>
      <name>ATR</name>
      <Placemark>
        <name>ATR-001</name>
        <Point><coordinates>-95.2832,29.9697,0</coordinates></Point>
      </Placemark>
    </Folder>
    <Folder>
      <name>TMC</name>
      <Placemark>
        <name>TMC-001 (2 PERSON)</name>
        <Point><coordinates>-95.2840,29.9655,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>TMC-002 (2 PERSON)</name>
        <Point><coordinates>-95.2849,29.9658,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>TMC-003</name>
        <Point><coordinates>-95.2880,29.9668,0</coordinates></Point>
      </Placemark>
    </Folder>
  </Document>
</kml>
"""


def test_is_bt_kmz_path_and_classify() -> None:
    assert is_bt_kmz_path("maps/26-450017 TMC Google Map.kmz") is True
    assert is_bt_kmz_path("maps/26-450017.kml") is True
    assert is_bt_kmz_path("maps/26-450017 Locations List.xlsx") is False
    assert classify_bt_plot_path("26-450017 TMC Google Map.kmz") == "kmz"
    assert classify_bt_plot_path("folder/doc.kml") == "kmz"


def test_extract_loc_code_and_study_type() -> None:
    assert extract_loc_code_from_placemark_label("TMC-001 (2 PERSON)") == "001"
    assert extract_loc_code_from_placemark_label("ATR-001") == "001"
    assert extract_loc_code_from_placemark_label("Loc 003") == "003"
    assert infer_study_type(name="TMC-001", folder="") == "TMC"
    assert infer_study_type(name="pin", folder="ATR") == "ATR"


def test_parse_synthetic_kmz_tmc_only() -> None:
    data = _make_kmz(SAMPLE_KML)
    placemarks = parse_kmz_or_kml_bytes(data, filename="sample.kmz")
    assert len(placemarks) == 4
    tmc = tmc_placemarks(placemarks)
    assert [p["location_index"] for p in tmc] == ["001", "002", "003"]
    assert all(p["study_type"] == "TMC" for p in tmc)
    assert tmc[0]["lat"] == pytest.approx(29.9655, abs=1e-4)
    assert tmc[0]["lng"] == pytest.approx(-95.2840, abs=1e-4)
    atr = atr_placemarks(placemarks)
    assert [p["location_index"] for p in atr] == ["a001"]
    assert atr[0]["study_type"] == "ATR"
    assert atr[0]["lat"] == pytest.approx(29.9697, abs=1e-4)
    assert atr[0]["lng"] == pytest.approx(-95.2832, abs=1e-4)
    assert atr_loc_index("001") == "a001"
    assert atr_loc_index("a1") == "a001"


def test_force_atr_treats_unlabeled_pins_as_atr() -> None:
    kml = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>001</name>
      <Point><coordinates>-95.2832,29.9697,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>TMC-002</name>
      <Point><coordinates>-95.2849,29.9658,0</coordinates></Point>
    </Placemark>
  </Document>
</kml>
"""
    placemarks = parse_kmz_or_kml_bytes(_make_kmz(kml), filename="26-770145 ATR.kmz")
    labeled = atr_placemarks(placemarks)
    assert labeled == []
    overlay = atr_placemarks(placemarks, force_atr=True)
    assert [p["location_index"] for p in overlay] == ["a001", "a002"]
    assert all(p["study_type"] == "ATR" for p in overlay)


@pytest.mark.skipif(not SAMPLE_HOUSTON.is_file(), reason="Sample Houston KMZ not on disk")
def test_sample_houston_kmz_excludes_atr() -> None:
    data = SAMPLE_HOUSTON.read_bytes()
    placemarks = parse_kmz_or_kml_bytes(data, filename=SAMPLE_HOUSTON.name)
    studies = {p.get("study_type") for p in placemarks}
    assert "TMC" in studies
    assert "ATR" in studies
    tmc = tmc_placemarks(placemarks)
    assert [p["location_index"] for p in tmc] == ["001", "002", "003"]
    assert all(p["study_type"] == "TMC" for p in tmc)
    # ATR-001 shares index 001 but must not appear in TMC set with ATR coords.
    atr = next(p for p in placemarks if p.get("study_type") == "ATR")
    assert atr["location_index"] == "001"
    assert atr["lat"] != tmc[0]["lat"]
    saved = atr_placemarks(placemarks)
    assert saved[0]["location_index"] == "a001"
    assert saved[0]["lat"] == atr["lat"]


@pytest.mark.skipif(not SAMPLE_TMC_ONLY.is_file(), reason="Sample TMC Google Map KMZ not on disk")
def test_sample_tmc_google_map_kmz() -> None:
    data = SAMPLE_TMC_ONLY.read_bytes()
    placemarks = parse_kmz_or_kml_bytes(data, filename=SAMPLE_TMC_ONLY.name)
    tmc = tmc_placemarks(placemarks)
    assert [p["location_index"] for p in tmc] == ["001", "002", "003"]
    assert len(placemarks) == 3
