from __future__ import annotations

from pathlib import Path

from app.services import metrocount_jobs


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


def test_process_metrocount_payload_skips_db_when_validation_has_warnings(
    tmp_path,
    monkeypatch,
) -> None:
    path = _class_gap_fixture(tmp_path)
    payload = path.read_bytes()
    ingest_calls: list[str] = []

    def fake_ingest(*_args, **_kwargs) -> int:
        ingest_calls.append("called")
        return 99

    monkeypatch.setattr(metrocount_jobs, "ingest_mc_class_txt_rows", fake_ingest)
    monkeypatch.setattr(metrocount_jobs, "ingest_mc_txt_rows", fake_ingest)
    monkeypatch.setattr(
        metrocount_jobs.job_trans_store,
        "find_existing_source_by_hash",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        metrocount_jobs.job_trans_store,
        "create_mc_dim_job_trans",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("dim should not be created")),
    )

    class FakeSession:
        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

    result = metrocount_jobs.process_metrocount_payload(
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
    assert result["db_saved"] is False
    assert result["inserted_count"] == 0
    assert result["validation_report"]["status"] == "warning"
