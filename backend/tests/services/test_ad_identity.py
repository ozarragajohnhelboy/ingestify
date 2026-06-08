from unittest.mock import patch

from app.services.ad_identity import (
    display_name_from_ad_record,
    normalize_sam_account_name,
    remote_user_from_proxy_headers,
    resolve_created_by_display_name,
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


@patch("app.services.ad_identity.lookup_ad_user")
def test_resolve_created_by_display_name_ldap_only(mock_lookup) -> None:
    mock_lookup.return_value = {"display_name": "Jane Doe", "sam_account_name": "jdoe"}
    assert resolve_created_by_display_name("CORP\\jdoe") == "Jane Doe"


@patch("app.services.ad_identity.lookup_ad_user")
def test_resolve_created_by_display_name_none_when_ldap_misses(mock_lookup) -> None:
    mock_lookup.return_value = None
    assert resolve_created_by_display_name("jdoe") is None
