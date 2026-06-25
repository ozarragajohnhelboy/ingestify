"""Typed upload records (parse output) distinct from SQLAlchemy DB models.

Parse layers produce ``UploadJobTrans`` (+ nested ``UploadTransObject``).
Persist layers convert them to insert mappings / ORM instances.
"""

from app.models.upload.records import UploadJobTrans, UploadSourceFile, UploadTransObject
from app.models.upload.orm_bridge import (
    job_trans_from_upload,
    trans_objects_from_upload,
)

__all__ = [
    "UploadJobTrans",
    "UploadSourceFile",
    "UploadTransObject",
    "job_trans_from_upload",
    "trans_objects_from_upload",
]
