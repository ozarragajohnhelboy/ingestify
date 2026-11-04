"""ATR KMZ pins sit on the project's own 001 rows. They never create an a001 row."""

import json
from unittest.mock import patch

from app.bt import bt_persist
from app.bt.bt_all_flow_state import _atr_row_index


class _Conn:
    def __init__(self) -> None:
        self.statements: list[tuple[str, dict]] = []

    def execute(self, statement, params=None):
        self.statements.append((str(statement), dict(params or {})))


def _pin(index: str, lat: float = 29.97, lng: float = -95.28) -> dict:
    return {"location_index": index, "lat": lat, "lng": lng, "name": f"ATR-{index}"}


@patch("app.bt.bt_persist._dim_loc_has", return_value=True)
def test_atr_pins_update_matching_rows_and_skip_the_rest(_has):
    conn = _Conn()
    rows = {"001": "loc-1", "002": "loc-2"}

    def find(_conn, _proj_id, index):
        return rows.get(index)

    with patch("app.bt.bt_persist._find_loc_id_by_index", side_effect=find):
        updated = bt_persist._plot_atr_pins_on_existing_locations(
            conn,
            proj_id="proj",
            pins=[_pin("a001"), _pin("a002"), _pin("a009")],
            filename="26-770145 ATR Google Map.kmz",
        )

    assert updated == 2
    assert [params["loc_id"] for _sql, params in conn.statements] == ["loc-1", "loc-2"]
    patch_body = json.loads(conn.statements[0][1]["payload"])
    assert patch_body["study_type"] == "ATR"
    assert patch_body["atr_code"] == "a001"
    assert patch_body["lat"] == 29.97
    # The row keeps its own index and source file.
    assert "location_index" not in patch_body
    assert "source_file" not in patch_body
    assert "INSERT" not in conn.statements[0][0].upper()


def test_atr_pin_without_coordinates_is_not_written():
    conn = _Conn()
    with patch("app.bt.bt_persist._find_loc_id_by_index", return_value="loc-1"):
        updated = bt_persist._plot_atr_pins_on_existing_locations(
            conn,
            proj_id="proj",
            pins=[{"location_index": "a001", "lat": None, "lng": None}],
            filename="x.kmz",
        )
    assert updated == 0
    assert conn.statements == []


def test_all_flow_matches_the_atr_row_by_its_001_index():
    assert _atr_row_index("a001") == "001"
    assert _atr_row_index("A12") == "012"
    assert _atr_row_index("001") == ""
    assert _atr_row_index("") == ""
    assert _atr_row_index("abc") == ""
