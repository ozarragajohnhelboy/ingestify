import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    Index,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class DimZone(Base):
    __tablename__ = "dim_zone"
    __table_args__ = (
        UniqueConstraint("zone_type", "zone_code", name="uq_dim_zone_type_code"),
        Index("idx_dim_zone_zone_id", "zone_id"),
        Index("idx_dim_zone_zone_code", "zone_code"),
    )

    zone_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    zone_code: Mapped[str | None] = mapped_column(nullable=True)
    zone_name: Mapped[str | None] = mapped_column(nullable=True)
    zone_type: Mapped[str | None] = mapped_column(nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    locations: Mapped[list["DimLoc"]] = relationship(back_populates="zone")
