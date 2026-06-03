from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

from starlette.requests import Request

from app.routers import metrocount


def test_existing_check_matches_hash_stored_as_object_etag(monkeypatch) -> None:
    content_hash = "a" * 64
    created_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "downloaded", "object_etag": content_hash},
        file_name="already-uploaded.txt",
        trans_id="existing-trans-id",
        created_at=created_at,
    )

    def fake_find_existing_sources_by_hashes(db, *, source, content_hashes):
        assert source == "mc_txt"
        assert content_hashes == [content_hash]
        return [stored]

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_hashes",
        fake_find_existing_sources_by_hashes,
    )

    response = asyncio.run(
        metrocount.check_existing_files(
            request=Request(
                {
                    "type": "http",
                    "method": "POST",
                    "path": "/api/metrocount/existing",
                    "headers": [],
                    "client": ("127.0.0.1", 12345),
                }
            ),
            payload=metrocount.MetroCountExistingCheckRequest(
                file_names=["new-name.txt"],
                file_hashes=[content_hash],
            ),
            db=object(),
        ),
    )

    assert response.total_checked == 1
    assert len(response.existing) == 1
    assert response.existing[0].file_name == "new-name.txt"
    assert response.existing[0].trans_id == "existing-trans-id"
    assert response.existing[0].created_at == created_at


def test_existing_check_does_not_fallback_to_filename(monkeypatch) -> None:
    def fake_find_existing_sources_by_hashes(db, *, source, content_hashes):
        assert source == "mc_txt"
        assert content_hashes == []
        return []

    def fail_filename_lookup(*args, **kwargs):
        raise AssertionError("MetroCount existing check must stay hash-based")

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_hashes",
        fake_find_existing_sources_by_hashes,
    )
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fail_filename_lookup,
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["same-name.txt"],
        file_hashes=[""],
        project_ref="PROJECT-1",
    )

    assert response.total_checked == 1
    assert response.existing == []
