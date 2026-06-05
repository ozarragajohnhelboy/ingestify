from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

from starlette.requests import Request

from app.routers import metrocount
from app.processors.metrocount import MC_DIM_JOB_TRANS_SOURCES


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
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert content_hashes == [content_hash]
        return [stored]

    def fake_ensure_project(db, project_ref):
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        return []

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_hashes",
        fake_find_existing_sources_by_hashes,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fake_find_existing_sources_by_filenames,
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


def test_existing_check_marks_same_filename_with_changed_hash(monkeypatch) -> None:
    incoming_hash = "a" * 64
    stored_hash = "b" * 64
    created_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "downloaded", "content_hash": stored_hash},
        file_name="same-name.txt",
        trans_id="existing-trans-id",
        created_at=created_at,
    )

    def fake_find_existing_sources_by_hashes(db, *, source, content_hashes):
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert content_hashes == [incoming_hash]
        return []

    def fake_ensure_project(db, project_ref):
        assert project_ref == "PROJECT-1"
        return SimpleNamespace(proj_id="project-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        assert proj_id == "project-uuid"
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert file_names == ["same-name.txt"]
        return [stored]

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_hashes",
        fake_find_existing_sources_by_hashes,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fake_find_existing_sources_by_filenames,
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["same-name.txt"],
        file_hashes=[incoming_hash],
        project_ref="PROJECT-1",
    )

    assert response.total_checked == 1
    assert len(response.existing) == 1
    assert response.existing[0].file_name == "same-name.txt"
    assert response.existing[0].trans_id == "existing-trans-id"
    assert response.existing[0].created_at == created_at
    assert response.existing[0].changes_found is True


def test_existing_check_uses_no_proj_id_scope_when_project_ref_missing(monkeypatch) -> None:
    """Location-only uploads (no project_ref) must search within NO_PROJ_ID, not globally."""
    incoming_hash = "a" * 64
    stored_hash = "b" * 64
    created_at = datetime(2026, 3, 15, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "downloaded", "content_hash": stored_hash},
        file_name="000123.txt",
        trans_id="no-proj-trans-id",
        created_at=created_at,
    )

    def fake_find_existing_sources_by_hashes(db, *, source, content_hashes):
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert content_hashes == [incoming_hash]
        return []

    def fake_ensure_project(db, project_ref):
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        assert proj_id == "no-proj-uuid"
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert file_names == ["000123.txt"]
        return [stored]

    def fake_find_existing_sources_by_filenames_global(db, *, source, file_names):
        raise AssertionError("global filename search must not run when project_ref is omitted")

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_hashes",
        fake_find_existing_sources_by_hashes,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fake_find_existing_sources_by_filenames,
    )
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames_global",
        fake_find_existing_sources_by_filenames_global,
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["000123.txt"],
        file_hashes=[incoming_hash],
        project_ref=None,
    )

    assert response.total_checked == 1
    assert len(response.existing) == 1
    assert response.existing[0].file_name == "000123.txt"
    assert response.existing[0].trans_id == "no-proj-trans-id"
    assert response.existing[0].changes_found is True


def test_existing_check_no_proj_id_no_changes_when_hashes_match(monkeypatch) -> None:
    """NO_PROJ_ID scope: same filename and matching hash → changes_found is False."""
    content_hash = "c" * 64
    created_at = datetime(2026, 3, 15, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "downloaded", "content_hash": content_hash},
        file_name="UNNAMED_STATION.txt",
        trans_id="global-unchanged-trans-id",
        created_at=created_at,
    )

    def fake_find_existing_sources_by_hashes(db, *, source, content_hashes):
        return []

    def fake_ensure_project(db, project_ref):
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        assert proj_id == "no-proj-uuid"
        return [stored]

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_hashes",
        fake_find_existing_sources_by_hashes,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fake_find_existing_sources_by_filenames,
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["UNNAMED_STATION.txt"],
        file_hashes=[content_hash],
        project_ref=None,
    )

    assert response.total_checked == 1
    assert len(response.existing) == 1
    assert response.existing[0].trans_id == "global-unchanged-trans-id"
    assert response.existing[0].changes_found is False