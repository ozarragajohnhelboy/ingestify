import sys
from types import ModuleType
from unittest.mock import MagicMock, patch

# ad_client imports ldap3 at module load; stub it so unit tests run without the package.
if "ldap3" not in sys.modules:
    _ldap3 = ModuleType("ldap3")
    for _name in ("ALL", "ANONYMOUS", "SIMPLE", "SUBTREE", "Connection", "Server"):
        setattr(_ldap3, _name, MagicMock(name=_name))
    _ldap3_utils = ModuleType("ldap3.utils")
    _ldap3_conv = ModuleType("ldap3.utils.conv")
    _ldap3_conv.escape_filter_chars = lambda value: value
    _ldap3_utils.conv = _ldap3_conv
    sys.modules["ldap3"] = _ldap3
    sys.modules["ldap3.utils"] = _ldap3_utils
    sys.modules["ldap3.utils.conv"] = _ldap3_conv

from app.services.ad_identity import (
    display_name_from_ad_record,
    normalize_sam_account_name,
    remote_user_from_proxy_headers,
    resolve_created_by_display_name,
    resolve_request_created_by,
)


def test_normalize_sam_account_name_strips_domain() -> None:
    assert normalize_sam_account_name("CORP\\jdoe") == "jdoe"
    assert normalize_sam_account_name("jdoe@corp.example") == "jdoe"


def test_remote_user_from_proxy_headers() -> None:
    assert remote_user_from_proxy_headers(x_remote_user="jdoe") == "jdoe"
    assert remote_user_from_proxy_headers(remote_user="CORP\\jdoe") == "CORP\\jdoe"
    assert remote_user_from_proxy_headers() is None


def test_display_name_from_ad_record_prefers_display_name() -> None:
    record = {"display_name": "Jane Doe", "sam_account_name": "jdoe"}
    assert display_name_from_ad_record(record) == "Jane Doe"


def test_display_name_from_ad_record_preserves_enye() -> None:
    record = {"displayName": "José Niño"}
    assert display_name_from_ad_record(record) == "José Niño"


def test_resolve_request_created_by_uses_jwt_name_with_unicode() -> None:
    class _State:
        created_by = "María Peña"
        user_info = {}

    class _Request:
        state = _State()

    assert resolve_request_created_by(_Request()) == "María Peña"


def test_resolve_request_created_by_falls_back_to_user_info_name() -> None:
    class _State:
        created_by = None
        user_info = {"name": "Señor Tester"}
        sam_account_name = "tester"

    class _Request:
        state = _State()

    assert resolve_request_created_by(_Request()) == "Señor Tester"


@patch("app.services.ad_identity.lookup_ad_user")
def test_resolve_created_by_display_name_ldap_only(mock_lookup) -> None:
    mock_lookup.return_value = {"display_name": "Jane Doe", "sam_account_name": "jdoe"}
    assert resolve_created_by_display_name("CORP\\jdoe") == "Jane Doe"


@patch("app.services.ad_identity.lookup_ad_user")
def test_resolve_created_by_display_name_none_when_ldap_misses(mock_lookup) -> None:
    mock_lookup.return_value = None
    assert resolve_created_by_display_name("jdoe") is None
