import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class DimLoc(Base):
    __tablename__ = "dim_loc"
    __table_args__ = (
        Index("idx_dim_loc_proj_id", "proj_id"),
        Index("idx_dim_loc_zone_id", "zone_id"),
        Index("idx_dim_loc_loc_index", "loc_index"),
    )

    loc_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    zone_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_zone.zone_id", ondelete="SET NULL"),
        nullable=True,
    )
    loc_index: Mapped[str | None] = mapped_column(nullable=True)
    loc_city: Mapped[str | None] = mapped_column(nullable=True)
    loc_county: Mapped[str | None] = mapped_column(nullable=True)
    loc_street_ns: Mapped[str | None] = mapped_column(nullable=True)
    loc_street_ew: Mapped[str | None] = mapped_column(nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="locations")
    zone: Mapped["DimZone | None"] = relationship(back_populates="locations")
    transactions: Mapped[list["JobTrans"]] = relationship(back_populates="location")
