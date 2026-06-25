import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Index,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class DimClientInfo(Base):
    __tablename__ = "dim_client_info"
    __table_args__ = (
        Index("idx_dim_client_info_client_id", "client_id"),
    )

    client_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    client_name: Mapped[str | None] = mapped_column(nullable=True)
    client_contact_name: Mapped[str | None] = mapped_column(nullable=True)
    client_contact_number: Mapped[str | None] = mapped_column(nullable=True)
    client_email: Mapped[str | None] = mapped_column(nullable=True)
    client_email_to: Mapped[str | None] = mapped_column(nullable=True)
    client_email_cc: Mapped[str | None] = mapped_column(nullable=True)
    client_email_bcc: Mapped[str | None] = mapped_column(nullable=True)
    client_map: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    client_locations_list: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    client_template_provided: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    projects: Mapped[list["DimProj"]] = relationship(back_populates="client")
