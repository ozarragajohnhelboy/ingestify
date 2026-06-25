import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class ProjDetails(Base):
    __tablename__ = "tbl_proj_details"
    __table_args__ = (
        Index("idx_tbl_proj_details_proj_id", "proj_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column("proj_dtls_id", UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="CASCADE"),
        nullable=True,
    )
    detail_type: Mapped[str | None] = mapped_column(nullable=True)
    detail_desc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="details")
