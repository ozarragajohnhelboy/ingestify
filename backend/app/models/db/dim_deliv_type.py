from sqlalchemy import SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class DimDelivType(Base):
    __tablename__ = "dim_deliv_type"

    deliv_type_id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=True)
    deliv_type_name: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
