import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class JobTrans(Base):
    __tablename__ = "tbl_job_trans"
    __table_args__ = (
        Index("idx_tbl_job_trans_trans_id", "trans_id"),
        Index("idx_tbl_job_trans_loc_id", "loc_id"),
        Index("idx_tbl_job_trans_interval", "interval_start"),
        Index("idx_tbl_job_trans_trans_interval", "trans_id", "interval_start"),
    )

    id: Mapped[uuid.UUID] = mapped_column("job_txn_id", UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trans_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_job_trans.trans_id", ondelete="CASCADE"),
        nullable=False,
    )
    loc_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_loc.loc_id", ondelete="SET NULL"),
        nullable=True,
    )
    zone_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    trajectory_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sequence_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    start_frame: Mapped[int | None] = mapped_column(Integer, nullable=True)
    end_frame: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lane: Mapped[int | None] = mapped_column(Integer, nullable=True)
    track_points_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    wheel_records_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    interval_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    job_dimension: Mapped["DimJobTrans"] = relationship(back_populates="transactions")
    location: Mapped["DimLoc | None"] = relationship(back_populates="transactions")
    trans_objects: Mapped[list["TransObject"]] = relationship(
        back_populates="job_trans",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
