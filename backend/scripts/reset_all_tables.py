"""Drop and recreate all SQLAlchemy tables."""
from __future__ import annotations

from app.db import Base, get_engine
from app.models import generator as _models  # noqa: F401


def main() -> None:
    engine = get_engine()
    if engine is None:
        raise SystemExit("DATABASE_URL not configured")

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    print("Dropped and recreated all tables.")


if __name__ == "__main__":
    main()
