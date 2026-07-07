from __future__ import annotations

import hashlib
from pathlib import Path

from app.metrocount import mc_jobs


def _class_gap_fixture(tmp_path: Path) -> Path:
    lines = [
        "*BEGIN 66 01 00004785 0060 0 5.5 0 2",
        "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13",
        "251118 0200 1 0000 0036 0001 0001 0006 0003 0000 0000 0000 0000 0000 0000 0000",
        "251118 0200 2 0000 0278 0038 0000 0006 0008 0000 0000 0000 0000 0000 0000 0000",
        "251118 0300 1 0000 0234 0014 0007 0008 0000 0000 0000 0000 0000 0000 0000 0000",
        "251118 0300 2 0000 0101 0044 0006 0010 0004 0000 0000 0000 0000 0000 0000 0000",
        "251118 0400 1 0000 0099 0013 0005 0003 0001 0000 0000 0000 0000 0000 0000 0000",
        "251118 0400 2 0000 0214 0006 0005 0011 0004 0000 0000 0000 0000 0000 0000 0000",
        "251118 0500 1 0000 0042 0046 0007 0003 0006 0000 0000 0000 0000 0000 0000 0000",
        "251118 0500 2 0000 0060 0035 0004 0011 0003 0000 0000 0000 0000 0000 0000 0000",
        "251118 0900 1 0000 0048 0014 0000 0010 0006 0000 0000 0000 0000 0000 0000 0000",
        "251118 0900 2 0000 0157 0004 0003 0010 0003 0000 0000 0000 0000 0000 0000 0000",
        "*END 66 01 00004785 0060 0 5.5 0 2",
    ]
    path = tmp_path / "00004785.txt"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_process_metrocount_payload_saves_db_when_validation_has_warnings(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    ingest_calls: list[str] = []

    def fake_ingest(*_args, **_kwargs) -> int:
        ingest_calls.append("called")
        return 99

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", fake_ingest)
    monkeypatch.setattr(
        mc_jobs,
        "_find_unchanged_upload",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "test-proj-id"})(),
    )
    fake_dim = type("Dim", (), {"trans_id": "test-trans-id", "project_code": "TEST", "payload": {}, "file_name": "", "capture_date": None, "parsing_method": "", "status": ""})()
    fake_dim._payload_get = lambda _key, default=None: default  # noqa: ARG005
    fake_dim._payload_set = lambda _key, _value: None  # noqa: ARG005
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        lambda *_args, **_kwargs: fake_dim,
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
    )

    assert ingest_calls == ["called"]
    assert result["db_saved"] is True
    assert result["inserted_count"] == 99
    assert result["validation_report"]["status"] == "warning"
    assert result["appended"] is False


def test_process_metrocount_payload_skips_duplicate_when_unchanged(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    content_hash = hashlib.sha256(payload).hexdigest()
    ingest_calls: list[str] = []

    existing_dim = type(
        "Dim",
        (),
        {
            "trans_id": "existing-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {
                "content_hash": content_hash,
                "class_movement_selection": "pair:NT/ST",
                "loc_index": "00004785",
            },
            "file_name": "00004785.txt",
        },
    )()
    existing_dim._payload_get = lambda key, default=None: (existing_dim.payload or {}).get(key, default)  # noqa: ARG005

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", lambda *_a, **_k: ingest_calls.append("called") or 0)
    monkeypatch.setattr(
        mc_jobs,
        "_find_unchanged_upload",
        lambda *_args, **_kwargs: existing_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def delete(self, _obj) -> None:
            raise AssertionError("must not delete rows for unchanged duplicate")

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
    )

    assert ingest_calls == []
    assert result["duplicate_skipped"] is True
    assert result["db_saved"] is False
    assert result["appended"] is False
    assert result["inserted_count"] == 0
    assert result["run_trans_id"] == "existing-trans-id"


def test_process_metrocount_payload_force_new_version_creates_new_entry(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    content_hash = hashlib.sha256(payload).hexdigest()
    ingest_calls: list[str] = []
    created_dims: list[str] = []

    existing_dim = type(
        "Dim",
        (),
        {
            "trans_id": "existing-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {
                "content_hash": content_hash,
                "class_movement_selection": "pair:NT/ST",
                "loc_index": "00004785",
            },
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "",
            "object_name": "00004785.txt",
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    existing_dim._payload_get = lambda key, default=None: (existing_dim.payload or {}).get(key, default)  # noqa: ARG005
    existing_dim._payload_set = lambda key, value: existing_dim.payload.__setitem__(key, value)  # noqa: ARG005

    new_dim = type(
        "Dim",
        (),
        {
            "trans_id": "new-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {},
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "",
            "object_name": "00004785.txt",
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    new_dim._payload_get = lambda key, default=None: (new_dim.payload or {}).get(key, default)  # noqa: ARG005
    new_dim._payload_set = lambda key, value: new_dim.payload.__setitem__(key, value)  # noqa: ARG005

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", lambda *_a, **_k: ingest_calls.append("called") or 9)
    monkeypatch.setattr(
        mc_jobs,
        "_find_unchanged_upload",
        lambda *_args, **_kwargs: existing_dim,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: existing_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        lambda *_args, **_kwargs: created_dims.append("created") or new_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def delete(self, _obj) -> None:
            return None

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
        force_new_version=True,
    )

    assert created_dims == ["created"]
    assert ingest_calls == ["called"]
    assert result["duplicate_skipped"] is False
    assert result["db_saved"] is True
    assert result["appended"] is True
    assert result["run_trans_id"] == "new-trans-id"


def test_process_metrocount_payload_force_new_version_creates_new_entry_for_different_filename(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    content_hash = hashlib.sha256(payload).hexdigest()
    ingest_calls: list[str] = []
    created_dims: list[str] = []

    existing_dim = type(
        "Dim",
        (),
        {
            "trans_id": "existing-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {
                "content_hash": content_hash,
                "class_movement_selection": "pair:NT/ST",
                "loc_index": "00004785",
            },
            "file_name": "403186 S.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "",
            "object_name": "403186 S.txt",
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    existing_dim._payload_get = lambda key, default=None: (existing_dim.payload or {}).get(key, default)  # noqa: ARG005
    existing_dim._payload_set = lambda key, value: existing_dim.payload.__setitem__(key, value)  # noqa: ARG005

    new_dim = type(
        "Dim",
        (),
        {
            "trans_id": "alias-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {},
            "file_name": "40185 S.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "",
            "object_name": "40185 S.txt",
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    new_dim._payload_get = lambda key, default=None: (new_dim.payload or {}).get(key, default)  # noqa: ARG005
    new_dim._payload_set = lambda key, value: new_dim.payload.__setitem__(key, value)  # noqa: ARG005

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", lambda *_a, **_k: ingest_calls.append("called") or 9)
    monkeypatch.setattr(
        mc_jobs,
        "_find_unchanged_upload",
        lambda *_args, **_kwargs: existing_dim,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        lambda *_args, **_kwargs: created_dims.append("created") or new_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def delete(self, _obj) -> None:
            return None

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="40185 S.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
        force_new_version=True,
    )

    assert created_dims == ["created"]
    assert ingest_calls == ["called"]
    assert result["duplicate_skipped"] is False
    assert result["db_saved"] is True
    assert result["run_trans_id"] == "alias-trans-id"


def test_process_metrocount_payload_skips_duplicate_preserves_async_job_dim(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()

    async_dim = type(
        "Dim",
        (),
        {
            "trans_id": "async-job-id",
            "payload": {"job_type": "metrocount_process", "idempotency_key": "abc"},
        },
    )()
    existing_dim = type(
        "Dim",
        (),
        {
            "trans_id": "existing-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {"content_hash": "same-hash"},
        },
    )()
    delete_calls: list[str] = []

    monkeypatch.setattr(mc_jobs, "_load_mc_dim", lambda _db, job_id: async_dim if job_id == "async-job-id" else None)
    monkeypatch.setattr(mc_jobs, "_find_unchanged_upload", lambda *_args, **_kwargs: existing_dim)
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def delete(self, obj) -> None:
            delete_calls.append(str(obj.trans_id))

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
        job_trans_id="async-job-id",
    )

    assert delete_calls == []
    assert result["duplicate_skipped"] is True
    assert result["appended"] is False


def test_process_metrocount_payload_appends_new_dim_for_changed_same_filename(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    delete_calls: list[str] = []
    ingest_calls: list[str] = []
    created_dims: list[str] = []

    existing_dim = type(
        "Dim",
        (),
        {
            "trans_id": "existing-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {"loc_id": "existing-loc-id", "loc_index": "00004785"},
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "",
            "object_name": "00004785.txt",
            "object_etag": "old-hash",
            "file_size_bytes": 1,
            "parse_date": None,
        },
    )()
    existing_dim._payload_get = lambda key, default=None: (existing_dim.payload or {}).get(key, default)  # noqa: ARG005
    existing_dim._payload_set = lambda key, value: existing_dim.payload.__setitem__(key, value)  # noqa: ARG005

    new_dim = type(
        "Dim",
        (),
        {
            "trans_id": "new-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {},
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "",
            "object_name": "00004785.txt",
            "object_etag": "new-hash",
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    new_dim._payload_get = lambda key, default=None: (new_dim.payload or {}).get(key, default)  # noqa: ARG005
    new_dim._payload_set = lambda key, value: new_dim.payload.__setitem__(key, value)  # noqa: ARG005

    def fake_ingest(*_args, **_kwargs) -> int:
        ingest_calls.append("called")
        return 12

    def fake_delete_tbl_job_trans_for_dim(db, dim) -> int:
        delete_calls.append(str(dim.trans_id))
        return 5

    def fake_create_dim(*_args, **_kwargs) -> object:
        created_dims.append("created")
        return new_dim

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", fake_ingest)
    monkeypatch.setattr(
        mc_jobs,
        "_find_unchanged_upload",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: existing_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "delete_tbl_job_trans_for_dim",
        fake_delete_tbl_job_trans_for_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        fake_create_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def delete(self, _obj) -> None:
            return None

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
    )

    assert delete_calls == []
    assert created_dims == ["created"]
    assert ingest_calls == ["called"]
    assert result["db_saved"] is True
    assert result["overwritten"] is False
    assert result["appended"] is True
    assert result["prior_trans_id"] == "existing-trans-id"
    assert result["run_trans_id"] == "new-trans-id"
    assert result["existing_trans_id"] == "existing-trans-id"


def test_process_metrocount_payload_append_preserves_async_job_dim(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    delete_calls: list[str] = []
    ingest_dim_ids: list[str] = []

    async_dim = type(
        "Dim",
        (),
        {
            "trans_id": "async-job-id",
            "project_code": "NO_PROJ_ID",
            "payload": {"job_type": "metrocount_process", "idempotency_key": "abc"},
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "queued",
            "object_name": "00004785.txt",
            "object_etag": "new-hash",
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    async_dim._payload_get = lambda key, default=None: (async_dim.payload or {}).get(key, default)  # noqa: ARG005
    async_dim._payload_set = lambda key, value: async_dim.payload.__setitem__(key, value)  # noqa: ARG005

    existing_dim = type(
        "Dim",
        (),
        {
            "trans_id": "existing-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {"loc_index": "00004785"},
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "downloaded",
            "object_name": "00004785.txt",
            "object_etag": "old-hash",
            "file_size_bytes": 1,
            "parse_date": None,
        },
    )()

    def fake_ingest(_db, *, dim, **_kwargs) -> int:
        ingest_dim_ids.append(str(dim.trans_id))
        return 12

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", fake_ingest)
    monkeypatch.setattr(
        mc_jobs,
        "_load_mc_dim",
        lambda _db, job_trans_id: async_dim if job_trans_id == "async-job-id" else None,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_unchanged_upload",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: existing_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "delete_tbl_job_trans_for_dim",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("must not delete prior rows")),
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("should not create new dim")),
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def delete(self, obj) -> None:
            delete_calls.append(f"deleted:{obj.trans_id}")

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
        job_trans_id="async-job-id",
    )

    assert "deleted:async-job-id" not in delete_calls
    assert ingest_dim_ids == ["async-job-id"]
    assert result["db_saved"] is True
    assert result["appended"] is True
    assert result["prior_trans_id"] == "existing-trans-id"
    assert result["run_trans_id"] == "async-job-id"


def test_duplicate_response_does_not_delete_async_job_dim(monkeypatch) -> None:
    async_dim = type(
        "Dim",
        (),
        {
            "trans_id": "async-job-id",
            "payload": {"job_type": "metrocount_process", "idempotency_key": "abc"},
        },
    )()
    existing_dim = type("Dim", (), {"trans_id": "existing-source-id", "project_code": "NO_PROJ_ID", "payload": {}})()
    delete_calls: list[str] = []

    monkeypatch.setattr(
        mc_jobs,
        "_is_legacy_queue_job_dim",
        lambda dim: bool((dim.payload or {}).get("job_type")),
    )

    class FakeSession:
        def delete(self, obj) -> None:
            delete_calls.append(str(obj.trans_id))

    mc_jobs._duplicate_response(
        db=FakeSession(),
        result={"kind": "volume", "row_count": 1, "rows": []},
        dim=async_dim,
        existing=existing_dim,
        content_hash="same-hash",
        selection_signature=None,
    )

    assert delete_calls == []


def test_movement_selection_signature_tracks_volume_override() -> None:
    assert mc_jobs._movement_selection_signature(
        detected_kind="volume",
        filename_movement=None,
        class_movement_pair=None,
        class_movement_override=None,
        volume_movement_override="NT",
    ) == "volume_override:NT"


def test_should_append_prior_upload_when_hash_changes() -> None:
    prior = type(
        "Dim",
        (),
        {"payload": {"content_hash": "old-hash", "class_movement_selection": "pair:NT/ST"}},
    )()
    assert mc_jobs._should_append_prior_upload(
        prior,
        content_hash="new-hash",
        selection_signature="pair:NT/ST",
    ) is True


def test_should_not_append_prior_upload_when_unchanged() -> None:
    prior = type(
        "Dim",
        (),
        {"payload": {"content_hash": "same-hash", "class_movement_selection": "pair:NT/ST"}},
    )()
    assert mc_jobs._should_append_prior_upload(
        prior,
        content_hash="same-hash",
        selection_signature="pair:NT/ST",
    ) is False


def test_should_append_prior_upload_when_selection_changes() -> None:
    prior = type(
        "Dim",
        (),
        {"payload": {"content_hash": "same-hash", "class_movement_selection": "volume_override:NT"}},
    )()
    assert mc_jobs._should_append_prior_upload(
        prior,
        content_hash="same-hash",
        selection_signature="volume_override:ST",
    ) is True


def test_process_metrocount_payload_appends_when_selection_changes_same_hash(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    content_hash = hashlib.sha256(payload).hexdigest()
    ingest_calls: list[str] = []

    async_dim = type(
        "Dim",
        (),
        {
            "trans_id": "async-job-id",
            "project_code": "NO_PROJ_ID",
            "payload": {"job_type": "metrocount_process"},
            "file_name": "00004785.txt",
            "capture_date": None,
            "parsing_method": "",
            "status": "queued",
            "object_name": "00004785.txt",
            "object_etag": content_hash,
            "file_size_bytes": len(payload),
            "parse_date": None,
        },
    )()
    async_dim._payload_get = lambda key, default=None: (async_dim.payload or {}).get(key, default)  # noqa: ARG005
    async_dim._payload_set = lambda key, value: async_dim.payload.__setitem__(key, value)  # noqa: ARG005

    prior_dim = type(
        "Dim",
        (),
        {
            "trans_id": "prior-trans-id",
            "project_code": "NO_PROJ_ID",
            "payload": {
                "content_hash": content_hash,
                "class_movement_selection": "volume_override:NT",
            },
            "file_name": "00004785.txt",
        },
    )()

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", lambda *_a, **_k: ingest_calls.append("called") or 9)
    monkeypatch.setattr(mc_jobs, "_load_mc_dim", lambda _db, job_id: async_dim if job_id == "async-job-id" else None)
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "find_existing_source_by_hash",
        lambda *_args, **_kwargs: prior_dim,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: prior_dim,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type("Proj", (), {"proj_id": "no-proj-uuid"})(),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref=None,
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
        job_trans_id="async-job-id",
    )

    assert ingest_calls == ["called"]
    assert result["duplicate_skipped"] is False
    assert result["appended"] is True
    assert result["prior_trans_id"] == "prior-trans-id"
    assert result["db_saved"] is True


def test_process_metrocount_payload_appends_for_same_hash_in_different_project(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    ingest_calls: list[str] = []

    monkeypatch.setattr(mc_jobs, "_publish_mc_normalized_rows", lambda *_a, **_k: ingest_calls.append("called") or 4)
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "find_existing_source_by_hash",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs,
        "_find_latest_prior_upload",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "ensure_project",
        lambda *_args, **_kwargs: type(
            "Proj",
            (),
            {"proj_id": f"proj-{_args[1] if len(_args) > 1 else 'unknown'}"},
        )(),
    )
    fake_dim = type("Dim", (), {"trans_id": "new-trans-id", "project_code": "PROJECT-B", "payload": {}, "file_name": "", "capture_date": None, "parsing_method": "", "status": ""})()
    fake_dim._payload_get = lambda _key, default=None: default  # noqa: ARG005
    fake_dim._payload_set = lambda _key, _value: None  # noqa: ARG005
    monkeypatch.setattr(
        mc_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        lambda *_args, **_kwargs: fake_dim,
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

    result = mc_jobs.process_metrocount_payload(
        FakeSession(),
        filename="00004785.txt",
        payload=payload,
        project_ref="PROJECT-B",
        movement_dir_1="NT",
        movement_dir_2="ST",
        movement_override=None,
        request_id="test-request",
    )

    assert ingest_calls == ["called"]
    assert result["duplicate_skipped"] is False
    assert result["appended"] is False
    assert result["db_saved"] is True


def test_find_unchanged_upload_requires_matching_selection_signature() -> None:
    prior_dim = type(
        "Dim",
        (),
        {
            "trans_id": "prior-trans-id",
            "payload": {
                "content_hash": "abc123",
                "class_movement_selection": "volume_override:NT",
            },
        },
    )()

    class FakeSession:
        pass

    class FakeStore:
        @staticmethod
        def find_existing_source_by_hash(*_args, **_kwargs):
            return prior_dim

    original = mc_jobs.job_trans_store
    mc_jobs.job_trans_store = FakeStore  # type: ignore[assignment]
    try:
        project = type("Proj", (), {"proj_id": "proj-uuid"})()
        unchanged = mc_jobs._find_unchanged_upload(
            FakeSession(),
            project=project,
            content_hash="abc123",
            selection_signature="pair:NT/ST",
            exclude_trans_id=None,
        )
    finally:
        mc_jobs.job_trans_store = original

    assert unchanged is None
