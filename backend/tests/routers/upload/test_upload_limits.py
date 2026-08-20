"""BT upload batch-size and plot/bulk cap helpers."""

from __future__ import annotations

from app.config import Settings
from app.routers.upload import DataVisualRequest, plot_bulk_too_large_message


def test_default_limits_accommodate_large_bt_batches() -> None:
    defaults = Settings.model_construct()
    assert defaults.upload_max_file_mb >= 256
    assert defaults.upload_max_total_mb >= 4096
    assert defaults.upload_max_concurrent_resumable >= 16
    assert defaults.plot_bulk_max_items >= 100
    assert defaults.rate_limit_resumable_init_per_min >= 1500
    assert defaults.rate_limit_plot_per_min >= 600


def test_plot_bulk_too_large_message_uses_batch_cap() -> None:
    assert plot_bulk_too_large_message(100, 100) is None
    assert plot_bulk_too_large_message(101, 100) == (
        "At most 100 files per plot batch (received 101)."
    )
    assert plot_bulk_too_large_message(0, 100) is None
    assert plot_bulk_too_large_message(2, 0) == "At most 1 files per plot batch (received 2)."


def test_data_visual_request_accepts_trans_id_map() -> None:
    body = DataVisualRequest(
        project_code="26-430064",
        destination_prefix="moved-from-storage/26-430064/001",
        object_names=["Manual-counts/Cars/26-430064 Cars-001.csv"],
        trans_ids_by_object_name={
            "Manual-counts/Cars/26-430064 Cars-001.csv": "trans-123",
            "ignored/path.csv": "trans-skip",
        },
    )
    assert body.trans_ids_by_object_name["Manual-counts/Cars/26-430064 Cars-001.csv"] == "trans-123"
