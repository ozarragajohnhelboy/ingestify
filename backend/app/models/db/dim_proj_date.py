import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class DimProjDate(Base):
    __tablename__ = "dim_proj_date"
    __table_args__ = (
        Index("idx_dim_proj_date_proj_id", "proj_id"),
        Index("idx_dim_proj_date_date_type", "date_type"),
    )

    proj_date_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="CASCADE"),
        nullable=True,
    )
    date_type: Mapped[str] = mapped_column(nullable=False)
    date_value: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="dates")
