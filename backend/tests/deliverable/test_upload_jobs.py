import asyncio

from app.deliverable import upload_jobs


def test_get_missing_job_returns_none() -> None:
    assert asyncio.run(upload_jobs.get_deliverable_upload_job("00000000-0000-0000-0000-000000000000")) is None
