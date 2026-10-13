"""Vehicle type resolution for CSV plot (folder + BT codes)."""

from unittest.mock import MagicMock, patch

import pytest

from app.bt.bt_parse import (
    csv_type_code_for_folder,
    manual_count_folder_from_object_name,
)
from app.services.vehicle_type_lookup import (
    VehicleTypeResolver,
    attach_vehicle_type,
    canonicalize_types_for_storage,
    derive_bt_register_type_code,
    normalize_bt_type_code,
    primary_type_token,
    register_bt_csv_vehicle_type,
)


def test_normalize_bt_type_code_formats_new_name():
    assert normalize_bt_type_code("new name") == "BT-NEW-NAME"
    assert normalize_bt_type_code("BT-CARS") == "BT-CARS"
    assert normalize_bt_type_code("Custom/Vehicle") == "BT-CUSTOM-VEHICLE"
    assert normalize_bt_type_code("Total") == "BT-TOTALS"
    assert normalize_bt_type_code("BT-TOTAL") == "BT-TOTALS"


def test_csv_type_codes_derive_from_folder_name():
    # No hardcoded alias table — the folder/token name is normalized as-is into BT-<NAME>.
    assert csv_type_code_for_folder("Cars") == "BT-CARS"
    assert csv_type_code_for_folder("Peds") == "BT-PEDS"
    assert csv_type_code_for_folder("Bikes") == "BT-BIKES"
    assert csv_type_code_for_folder("TTST") == "BT-TTST"
    assert csv_type_code_for_folder("Total") == "BT-TOTALS"
    assert csv_type_code_for_folder("Totals") == "BT-TOTALS"
    assert csv_type_code_for_folder("BT-TOTAL") == "BT-TOTALS"


def test_manual_count_folder_from_peds_path():
    # Filename token ("Peds_Peds") is authoritative over the path folder ("Peds").
    folder = manual_count_folder_from_object_name("Manual-counts/Peds/26-430064 Peds_Peds-001.csv")
    assert folder == "PEDS-PEDS"
    assert csv_type_code_for_folder(folder) == "BT-PEDS-PEDS"


def _fetchone_result(value):
    result = MagicMock()
    result.fetchone.return_value = value
    return result


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_canonicalizes_from_folder(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-uuid-cars", "BT-CARS", "Cars", ["CARS"]),
        ("vt-uuid-buses", "BT-BUSES", "Buses", ["BUSES"]),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    resolver.set_default_from_object_name("Manual-counts/Cars/26-430064 Cars-001.csv")

    row = {"movement": "NT", "types": ["BT-CARS"], "payload": {}}
    types, vehicle_type_id = resolver.resolve(
        row, object_name="Manual-counts/Cars/26-430064 Cars-001.csv"
    )

    assert types == ["BT-CARS"]
    assert vehicle_type_id == "vt-uuid-cars"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_bike_drops_fhwa(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-bikes", "BT-BIKES", "Bikes", ["BIKES", "BIKE"]),
        ("vt-fhwa1", "FHWA1", None, ["FHWA1"]),
    ]
    conn.execute.return_value = load_result

    out = canonicalize_types_for_storage(conn, ["BIKE", "FHWA1"])
    assert out == ["BT-BIKES"]


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_ebike_stays_separate_from_bt_bikes(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-bikes", "BT-BIKES", "Bikes", ["BIKES", "BIKE"]),
        ("vt-ebikes", "BT-E-BIKES", "E-Bikes", ["EBIKE", "E-BIKE", "EBIKES", "E-BIKES"]),
    ]
    conn.execute.return_value = load_result

    out = canonicalize_types_for_storage(conn, ["EBIKE"])
    assert out == ["BT-E-BIKES"]


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_fhwa_only(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-fhwa2", "FHWA2", None, ["FHWA2"]),
    ]
    conn.execute.return_value = load_result

    out = canonicalize_types_for_storage(conn, ["FHWA2"])
    assert out == ["FHWA2"]


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_auto_registers_unknown_bt_csv_type(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-uuid-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-new", "BT-NEW-VEHICLE")
    conn.execute.side_effect = [load_result, insert_result]

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    types, vehicle_type_id = resolver.resolve(
        {"types": ["BT-NEW-VEHICLE"], "movement": "NT"},
        object_name="Manual-counts/New-Vehicle/26-430064.csv",
    )

    assert types == ["BT-NEW-VEHICLE"]
    assert vehicle_type_id == "vt-new"
    assert conn.execute.call_count == 2


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_without_auto_register_keeps_null_vehicle_type_id(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = []
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=False)
    types, vehicle_type_id = resolver.resolve(
        {"types": ["BT-UNKNOWN"], "movement": "NT"},
        object_name="Manual-counts/Unknown/26-430064.csv",
    )

    assert types == ["BT-UNKNOWN"]
    assert vehicle_type_id is None
    assert conn.execute.call_count == 1


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolver_auto_registers_single_unit_from_filename(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-uuid-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-single-unit", "BT-SINGLE-UNIT")
    conn.execute.side_effect = [load_result, insert_result]

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    resolver.set_default_from_object_name("26-450017 Single unit-001.csv")
    types, vehicle_type_id = resolver.resolve(
        {"types": ["BT-SINGLE-UNIT"], "movement": "NT"},
        object_name="26-450017 Single unit-001.csv",
    )

    assert types == ["BT-SINGLE-UNIT"]
    assert vehicle_type_id == "vt-single-unit"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_bt_csv_vehicle_type_inserts_bt_prefix(_mock_ready):
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-1", "BT-MICRO-MOBILE")
    conn.execute.return_value = insert_result

    code, vehicle_type_id = register_bt_csv_vehicle_type(
        conn,
        type_code="micro mobile",
        manual_count_folder="Micro-mobile",
        legacy_tokens=["MICRO-MOBILE"],
    )

    assert code == "BT-MICRO-MOBILE"
    assert vehicle_type_id == "vt-1"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_legacy_codes_keep_unicode_literal(_mock_ready):
    """SQL_ASCII jsonb rejects \\uXXXX escapes such as a curly apostrophe."""
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-1", "BT-DESPINO")
    conn.execute.return_value = insert_result

    register_bt_csv_vehicle_type(
        conn,
        type_code="Despino",
        legacy_tokens=["N MACARTHUR DR E BET DESPINO\u2019S"],
    )

    params = conn.execute.call_args.args[1]
    legacy = params["legacy_codes"]
    assert "\u2019" in legacy
    assert "\\u2019" not in legacy


def test_primary_type_token_empty_and_blank():
    assert primary_type_token(None) is None
    assert primary_type_token([]) is None
    assert primary_type_token([""]) is None
    assert primary_type_token(["  "]) is None
    assert primary_type_token(["cars"]) == "CARS"


def test_normalize_bt_type_code_empty_and_bt_dash_only():
    assert normalize_bt_type_code(None) is None
    assert normalize_bt_type_code("") is None
    assert normalize_bt_type_code("   ") is None
    assert normalize_bt_type_code("BT-") is None
    assert normalize_bt_type_code("BT---") is None


def test_derive_bt_register_type_code_branches():
    assert derive_bt_register_type_code(token="Custom Type", folder=None) == "BT-CUSTOM-TYPE"
    assert derive_bt_register_type_code(token="FHWA1", folder="Cars") == "BT-CARS"
    assert derive_bt_register_type_code(token="FHWA1", folder=None) == "BT-FHWA1"
    assert derive_bt_register_type_code(token=None, folder="Buses") == "BT-BUSES"
    assert derive_bt_register_type_code(token=None, folder=None) is None
    assert derive_bt_register_type_code(token="BT-", folder=None) is None


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_merges_json_and_plain_legacy_codes(_mock_ready):
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = None
    select_result = MagicMock()
    select_result.fetchone.return_value = ("vt-existing", "BT-CARS", '["CARS"]')
    update_result = MagicMock()
    conn.execute.side_effect = [insert_result, select_result, update_result]

    code, vehicle_type_id = register_bt_csv_vehicle_type(
        conn,
        type_code="BT-CARS",
        legacy_tokens=["cars", "BT-CARS", "AUTO", ""],
    )
    assert code == "BT-CARS"
    assert vehicle_type_id == "vt-existing"
    assert conn.execute.call_count == 3


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_merges_invalid_json_legacy_string(_mock_ready):
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = None
    select_result = MagicMock()
    select_result.fetchone.return_value = ("vt-existing", "BT-CARS", "not-json")
    update_result = MagicMock()
    conn.execute.side_effect = [insert_result, select_result, update_result]

    code, _ = register_bt_csv_vehicle_type(conn, type_code="BT-CARS", legacy_tokens=["SEDAN"])
    assert code == "BT-CARS"
    assert conn.execute.call_count == 3


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_conflict_selects_existing(_mock_ready):
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = None
    select_result = MagicMock()
    select_result.fetchone.return_value = ("vt-existing", "BT-CARS", None)
    conn.execute.side_effect = [insert_result, select_result]

    code, vehicle_type_id = register_bt_csv_vehicle_type(conn, type_code="BT-CARS")
    assert code == "BT-CARS"
    assert vehicle_type_id == "vt-existing"
    assert conn.execute.call_count == 2


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_register_conflict_missing_existing_raises(_mock_ready):
    conn = MagicMock()
    insert_result = MagicMock()
    insert_result.fetchone.return_value = None
    select_result = MagicMock()
    select_result.fetchone.return_value = None
    conn.execute.side_effect = [insert_result, select_result]

    with pytest.raises(RuntimeError, match="Could not register or load"):
        register_bt_csv_vehicle_type(conn, type_code="BT-GONE")


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_empty_and_none(_mock_ready):
    conn = MagicMock()
    assert canonicalize_types_for_storage(conn, None) is None
    assert canonicalize_types_for_storage(conn, []) is None
    assert canonicalize_types_for_storage(conn, ["", "  "]) is None


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_canonicalize_unresolved_token_kept(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = []
    conn.execute.return_value = load_result

    out = canonicalize_types_for_storage(conn, ["CUSTOM-TYPE"])
    assert out == ["CUSTOM-TYPE"]


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_set_default_from_object_name_when_folder_missing(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    resolver.set_default_from_object_name("not-a-manual-count-path.bin")
    assert resolver._default_folder_entry is None


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolve_via_csv_folder_code_when_title_missing(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    # type_code cached, but no manual_count_folder / title alias registered
    load_result.fetchall.return_value = [
        ("vt-custom", "BT-CUSTOM", None, None),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    types, vt_id = resolver.resolve(
        {"types": ["UNKNOWN"], "manual_count_folder": "Custom"},
    )
    assert types == ["BT-CUSTOM"]
    assert vt_id == "vt-custom"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolve_uses_default_folder_entry(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    resolver.set_default_from_object_name("Manual-counts/Cars/26-430064 Cars-001.csv")
    types, vt_id = resolver.resolve({"types": ["NOT-IN-CACHE"]})
    assert types == ["BT-CARS"]
    assert vt_id == "vt-cars"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_resolve_types_none_derives_from_folder(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-buses", "BT-BUSES", "Buses", ["BUSES"]),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    types, vt_id = resolver.resolve(
        {"types": None, "manual_count_folder": "Buses"},
    )
    assert types == ["BT-BUSES"]
    assert vt_id == "vt-buses"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_auto_register_skips_when_no_derivable_code(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = []
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    types, vt_id = resolver.resolve({"types": ["BT-"]})
    assert types == ["BT-"]
    assert vt_id is None
    # Only the initial dim_vehicle_type load — no INSERT
    assert conn.execute.call_count == 1


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_auto_register_prefers_folder_over_fhwa_token(_mock_ready):
    """FHWA tokens are skipped for registration; folder drives the BT code instead."""
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = []
    insert_result = MagicMock()
    insert_result.fetchone.return_value = ("vt-cars", "BT-CARS")
    conn.execute.side_effect = [load_result, insert_result]

    resolver = VehicleTypeResolver(conn, auto_register_bt_csv=True)
    types, vt_id = resolver.resolve(
        {"types": ["FHWA3"], "manual_count_folder": "Cars"},
    )
    assert types == ["BT-CARS"]
    assert vt_id == "vt-cars"


@patch("app.services.vehicle_type_lookup.ensure_vehicle_types_ready", return_value=0)
def test_attach_vehicle_type_with_and_without_resolver(_mock_ready):
    conn = MagicMock()
    load_result = MagicMock()
    load_result.fetchall.return_value = [
        ("vt-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    conn.execute.return_value = load_result

    resolver = VehicleTypeResolver(conn)
    types, vt_id = attach_vehicle_type(
        conn,
        {"types": ["BT-CARS"]},
        resolver=resolver,
    )
    assert types == ["BT-CARS"]
    assert vt_id == "vt-cars"

    # One-off path constructs its own resolver
    conn2 = MagicMock()
    load2 = MagicMock()
    load2.fetchall.return_value = [
        ("vt-cars", "BT-CARS", "Cars", ["CARS"]),
    ]
    conn2.execute.return_value = load2
    types2, vt_id2 = attach_vehicle_type(
        conn2,
        {"types": ["BT-CARS"]},
        object_name="Manual-counts/Cars/26-430064 Cars-001.csv",
    )
    assert types2 == ["BT-CARS"]
    assert vt_id2 == "vt-cars"
