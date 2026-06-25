import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Index,
    Integer,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class DimVehicleType(Base):
    __tablename__ = "dim_vehicle_type"
    __table_args__ = (
        Index("idx_dim_vehicle_type_source_system", "source_system"),
        Index("idx_dim_vehicle_type_manual_count_folder", "manual_count_folder"),
    )

    vehicle_type_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    type_code: Mapped[str] = mapped_column(nullable=False, unique=True)
    display_name: Mapped[str] = mapped_column(Text, nullable=False)
    source_system: Mapped[str] = mapped_column(nullable=False)
    category: Mapped[str | None] = mapped_column(nullable=True)
    fhwa_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    manual_count_folder: Mapped[str | None] = mapped_column(nullable=True)
    legacy_codes: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    trans_objects: Mapped[list["TransObject"]] = relationship(back_populates="vehicle_type")
