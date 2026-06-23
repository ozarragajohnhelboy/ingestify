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

    def fake_find_existing_source_by_hash(db, *, proj_id, source, content_hash: str, exclude_trans_id=None):
        assert proj_id == "no-proj-uuid"
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert content_hash == "a" * 64
        return stored

    def fake_ensure_project(db, project_ref):
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        return []

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        fake_find_existing_source_by_hash,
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
    assert response.existing[0].matched_file_name == "already-uploaded.txt"
    assert response.existing[0].filename_conflict is False
    assert response.existing[0].trans_id == "existing-trans-id"
    assert response.existing[0].created_at == created_at


def test_existing_check_hash_match_uses_upload_filename_when_stored_name_differs(monkeypatch) -> None:
    content_hash = "e" * 64
    created_at = datetime(2026, 6, 20, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "downloaded", "object_etag": content_hash},
        file_name="403186 S.txt",
        trans_id="stored-trans-id",
        created_at=created_at,
    )

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        lambda *_args, **_kwargs: stored,
    )
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: SimpleNamespace(proj_id="no-proj-uuid"),
    )
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        lambda *_args, **_kwargs: [],
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["40185 S.txt"],
        file_hashes=[content_hash],
        project_ref=None,
    )

    assert len(response.existing) == 1
    row = response.existing[0]
    assert row.file_name == "40185 S.txt"
    assert row.matched_file_name == "403186 S.txt"
    assert row.filename_conflict is False
    assert row.changes_found is False


def test_existing_check_marks_same_filename_with_changed_hash(monkeypatch) -> None:
    incoming_hash = "a" * 64
    stored_hash = "b" * 64
    created_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "downloaded", "file_hash": stored_hash},
        file_name="same-name.txt",
        trans_id="existing-trans-id",
        created_at=created_at,
    )

    def fake_find_existing_source_by_hash(db, *, proj_id, source, content_hash, exclude_trans_id=None):
        return None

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
        "find_existing_source_by_hash",
        fake_find_existing_source_by_hash,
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
    assert response.existing[0].stored_file_hash == stored_hash
    assert response.existing[0].filename_conflict is True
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

    def fake_find_existing_source_by_hash(db, *, proj_id, source, content_hash, exclude_trans_id=None):
        return None

    def fake_ensure_project(db, project_ref):
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        assert proj_id == "no-proj-uuid"
        assert source == MC_DIM_JOB_TRANS_SOURCES
        assert file_names == ["000123.txt"]
        return [stored]

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        fake_find_existing_source_by_hash,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fake_find_existing_sources_by_filenames,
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


def test_existing_check_does_not_match_hash_from_other_project(monkeypatch) -> None:
    content_hash = "d" * 64

    def fake_find_existing_source_by_hash(db, *, proj_id, source, content_hash, exclude_trans_id=None):
        assert proj_id == "project-b-uuid"
        return None

    def fake_ensure_project(db, project_ref):
        assert project_ref == "26-360050"
        return SimpleNamespace(proj_id="project-b-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        return []

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        fake_find_existing_source_by_hash,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        fake_find_existing_sources_by_filenames,
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["000123.txt"],
        file_hashes=[content_hash],
        project_ref="26-360050",
    )

    assert response.total_checked == 1
    assert response.existing == []


def test_existing_check_treats_empty_and_no_proj_id_as_same_scope(monkeypatch) -> None:
    incoming_hash = "a" * 64
    stored_hash = "b" * 64
    stored = SimpleNamespace(
        payload={"status": "downloaded", "content_hash": stored_hash},
        file_name="000123.txt",
        trans_id="no-proj-trans-id",
        created_at=datetime(2026, 3, 15, tzinfo=timezone.utc),
    )
    ensured: list[str] = []

    def fake_ensure_project(db, project_ref):
        ensured.append(project_ref)
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(metrocount.job_trans_store, "ensure_project", fake_ensure_project)
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        lambda *_args, **_kwargs: [stored],
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["000123.txt"],
        file_hashes=[incoming_hash],
        project_ref="",
    )

    assert ensured == ["NO_PROJ_ID"]
    assert len(response.existing) == 1
    assert response.existing[0].changes_found is True


def test_existing_check_marks_changed_hash_when_status_completed(monkeypatch) -> None:
    incoming_hash = "a" * 64
    stored_hash = "b" * 64
    created_at = datetime(2026, 6, 15, tzinfo=timezone.utc)
    stored = SimpleNamespace(
        payload={"status": "completed", "file_hash": stored_hash},
        file_name="381000131.PRN",
        trans_id="existing-trans-id",
        created_at=created_at,
    )

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: SimpleNamespace(proj_id="no-proj-uuid"),
    )
    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_sources_by_filenames",
        lambda *_args, **_kwargs: [stored],
    )

    response = metrocount._check_existing_metrocount_sources(
        db=object(),
        file_names=["381000131.PRN"],
        file_hashes=[incoming_hash],
        project_ref=None,
    )

    assert len(response.existing) == 1
    assert response.existing[0].filename_conflict is True
    assert response.existing[0].changes_found is True
    assert response.existing[0].stored_file_hash == stored_hash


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

    def fake_find_existing_source_by_hash(db, *, proj_id, source, content_hash, exclude_trans_id=None):
        return stored

    def fake_ensure_project(db, project_ref):
        assert project_ref == "NO_PROJ_ID"
        return SimpleNamespace(proj_id="no-proj-uuid")

    def fake_find_existing_sources_by_filenames(db, *, proj_id, source, file_names):
        assert proj_id == "no-proj-uuid"
        return [stored]

    monkeypatch.setattr(
        metrocount.job_trans_store,
        "find_existing_source_by_hash",
        fake_find_existing_source_by_hash,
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
