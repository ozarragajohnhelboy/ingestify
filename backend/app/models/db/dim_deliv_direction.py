from sqlalchemy import SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class DimDelivDirection(Base):
    __tablename__ = "dim_deliv_direction"

    direction_id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=True)
    direction_name: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
