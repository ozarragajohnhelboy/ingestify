from __future__ import annotations

import uuid

try:
    from uuid6 import uuid7 as _uuid7  # type: ignore
except Exception:  # pragma: no cover
    _uuid7 = None


def new_uuid() -> uuid.UUID:
    if _uuid7 is not None:
        return _uuid7()
    return uuid.uuid4()
