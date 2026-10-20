import asyncio

from app.deliverable import upload_jobs


def _use_job_db(monkeypatch, path) -> None:
    monkeypatch.setenv(upload_jobs._DB_ENV, str(path))


def test_get_missing_job_returns_none(tmp_path, monkeypatch) -> None:
    _use_job_db(monkeypatch, tmp_path / "jobs.sqlite")
    assert asyncio.run(upload_jobs.get_deliverable_upload_job("00000000-0000-0000-0000-000000000000")) is None


def test_completed_job_is_visible_on_a_new_connection(tmp_path, monkeypatch) -> None:
    """Status polls from another uvicorn worker must see the job that accepted the upload."""
    _use_job_db(monkeypatch, tmp_path / "jobs.sqlite")

    async def _mark_completed(job_id: str, work: upload_jobs.DeliverableUploadWork) -> None:
        upload_jobs._mark(
            job_id,
            status="completed",
            files_done=work.payloads and len(work.payloads),
            registered=[{"ok": True, "uploaded_filename": work.payloads[0][0]}],
        )

    monkeypatch.setattr(upload_jobs, "_run_deliverable_upload_job", _mark_completed)

    async def _scenario():
        work = upload_jobs.DeliverableUploadWork(
            payloads=[("26-100004-036_Class.xlsx", b"xlsx")],
            project_code="26-100004",
            location_index="036",
            created_by="tester",
            request_id="req-1",
        )
        accepted = await upload_jobs.enqueue_deliverable_upload(work)
        for _ in range(20):
            seen = await upload_jobs.get_deliverable_upload_job(accepted.job_id)
            if seen is not None and seen.status == "completed":
                return seen
            await asyncio.sleep(0.01)
        return await upload_jobs.get_deliverable_upload_job(accepted.job_id)

    seen = asyncio.run(_scenario())
    assert seen is not None
    assert seen.status == "completed"
    assert seen.registered[0]["uploaded_filename"] == "26-100004-036_Class.xlsx"
    assert seen.registered[0]["ok"] is True
