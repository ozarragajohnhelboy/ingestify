import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, SmallInteger, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class TblDeliverable(Base):
    __tablename__ = "tbl_deliverable"

    deliv_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id"),
        nullable=False,
    )
    proj_date_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj_date.proj_date_id"),
        nullable=False,
    )
    deliv_type_id: Mapped[int] = mapped_column(
        SmallInteger,
        ForeignKey("dim_deliv_type.deliv_type_id"),
        nullable=False,
    )
    interval: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    interval_type_id: Mapped[int | None] = mapped_column(
        SmallInteger,
        ForeignKey("dim_deliv_interval_type.interval_type_id"),
        nullable=True,
    )
    bin_type_id: Mapped[int | None] = mapped_column(
        ForeignKey("dim_deliv_bin_type.bin_type_id"),
        nullable=True,
    )
    direction_id: Mapped[int | None] = mapped_column(
        SmallInteger,
        ForeignKey("dim_deliv_direction.direction_id"),
        nullable=True,
    )
    direction_json: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    uploaded_filename: Mapped[str | None] = mapped_column(Text, nullable=True)
    appendix_json: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    configs: Mapped[list["CfgDeliverableConfig"]] = relationship(
        back_populates="deliverable",
        cascade="all, delete-orphan",
    )
