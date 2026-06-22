from app.services.vehicle_type_constants import VEHICLE_TYPE_SEED


def test_vehicle_type_seed_includes_trj_and_bt_codes():
    codes = {row["type_code"] for row in VEHICLE_TYPE_SEED}
    assert "FHWA1" in codes
    assert "FHWA13" in codes
    assert "BT-CARS" in codes
    assert "BT-BUSES" in codes
    assert "BT-CLASS-05" in codes
    assert len(VEHICLE_TYPE_SEED) == 41  # FHWA(13) + BT core(7) + Class 1-13(13) + Totals + extended folders(7)
