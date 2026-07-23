"""Deliverable fact tables that share raw upload dimensions.

Shared dims (unchanged raw schemas): dim_job_trans, dim_proj, dim_loc, dim_zone,
dim_client_info, dim_vehicle_type, tbl_proj_details.

Deliverable-only facts: tbl_deliv_job_trans, tbl_deliv_object, dim_deliv_assets.
Deliverable uploads are identified by dim_job_trans.source = 'deliverable'.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, synonym

from app.db import Base


class DelivJobTrans(Base):
    """One interval row at a location — trans_id → dim_job_trans, loc_id → dim_loc."""

    __tablename__ = "tbl_deliv_job_trans"
    __table_args__ = (
        Index("idx_tbl_deliv_job_trans_trans_id", "trans_id"),
        Index("idx_tbl_deliv_job_trans_loc_id", "loc_id"),
        Index("idx_tbl_deliv_job_trans_interval", "interval_start"),
    )

    job_txn_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    study_id = synonym("job_txn_id")

    trans_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_job_trans.trans_id", ondelete="CASCADE"),
        nullable=False,
    )
    ingest_id = synonym("trans_id")

    loc_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_loc.loc_id", ondelete="SET NULL"),
        nullable=True,
    )
    interval_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DelivTransObject(Base):
    """Count/speed fact — vehicle_type_id references shared dim_vehicle_type."""

    __tablename__ = "tbl_deliv_object"
    __table_args__ = (
        Index("idx_tbl_deliv_object_job_txn_id", "job_txn_id"),
        Index("idx_tbl_deliv_object_movement", "movement"),
        Index("idx_tbl_deliv_object_vehicle_type_id", "vehicle_type_id"),
    )

    trans_obj_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    fact_id = synonym("trans_obj_id")

    job_txn_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tbl_deliv_job_trans.job_txn_id", ondelete="CASCADE"),
        nullable=False,
    )
    study_id = synonym("job_txn_id")

    entry_name: Mapped[str | None] = mapped_column(nullable=True)
    exit_name: Mapped[str | None] = mapped_column(nullable=True)
    movement: Mapped[str | None] = mapped_column(nullable=True)
    vehicle_type_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_vehicle_type.vehicle_type_id", ondelete="SET NULL"),
        nullable=True,
    )
    count_value: Mapped[int | None] = mapped_column(Integer, nullable=True)
    speed: Mapped[float | None] = mapped_column(Float, nullable=True)


class DelivAsset(Base):
    """Non-tabular attachments (pdf/jpg/png/kmz/…) linked to a deliverable project.

    Always linked to a project (proj_id → dim_proj) so assets can be tracked even
    when uploaded standalone (no primary tabular file in the same batch). When a
    primary upload exists in the batch, trans_id also links to that dim_job_trans row.
    File bytes are stored in file_data so assets can be downloaded/viewed later.
    """

    __tablename__ = "dim_deliv_assets"
    __table_args__ = (
        Index("idx_dim_deliv_assets_trans_id", "trans_id"),
        Index("idx_dim_deliv_assets_proj_id", "proj_id"),
        Index("idx_dim_deliv_assets_file_hash", "file_hash"),
    )

    asset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    supplemental_id = synonym("asset_id")

    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    trans_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_job_trans.trans_id", ondelete="CASCADE"),
        nullable=True,
    )
    file_name: Mapped[str] = mapped_column(nullable=False)
    file_ext: Mapped[str | None] = mapped_column(nullable=True)
    content_type: Mapped[str | None] = mapped_column(nullable=True)
    file_hash: Mapped[str | None] = mapped_column(nullable=True)
    file_data: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    @property
    def file_size_bytes(self) -> int | None:
        """Computed on the fly from stored bytes — not a persisted column."""
        return len(self.file_data) if self.file_data is not None else None


# Back-compat alias — the table/model was renamed from tbl_deliv_supplemental to dim_deliv_assets.
DelivSupplemental = DelivAsset

DimStudy = DelivJobTrans
FactCountObservation = DelivTransObject
