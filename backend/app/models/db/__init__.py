"""Database models package.

Each table lives in its own module here. Importing this package registers
every model class on ``app.db.Base`` so ``Base.metadata`` includes all tables.
Import models directly from ``app.models.db``, e.g.::

    from app.models.db import DimJobTrans, JobTrans, TransObject
"""

from app.models.db.cfg_template_asset import GeneratorTemplateAsset
from app.models.db.cfg_deliverable_config import CfgDeliverableConfig
from app.models.db.dim_client_info import DimClientInfo
from app.models.db.dim_deliv_bin_type import DimDelivBinType
from app.models.db.dim_deliv_direction import DimDelivDirection
from app.models.db.dim_deliv_interval_type import DimDelivIntervalType
from app.models.db.dim_deliv_type import DimDelivType
from app.models.db.dim_job_trans import DimJobTrans
from app.models.db.dim_loc import DimLoc
from app.models.db.dim_proj import DimProj
from app.models.db.dim_proj_date import DimProjDate
from app.models.db.dim_vehicle_type import DimVehicleType
from app.models.db.dim_zone import DimZone
from app.models.db.json_export_chunk_session import JsonExportChunkReceipt, JsonExportChunkSession
from app.models.db.tbl_deliverable import TblDeliverable
from app.models.db.tbl_job_trans import JobTrans
from app.models.db.tbl_proj_details import ProjDetails
from app.models.db.tbl_trans_object import TransObject

__all__ = [
    "CfgDeliverableConfig",
    "DimClientInfo",
    "DimDelivBinType",
    "DimDelivDirection",
    "DimDelivIntervalType",
    "DimDelivType",
    "DimJobTrans",
    "DimLoc",
    "DimProj",
    "DimProjDate",
    "DimVehicleType",
    "DimZone",
    "GeneratorTemplateAsset",
    "JobTrans",
    "JsonExportChunkReceipt",
    "JsonExportChunkSession",
    "ProjDetails",
    "TblDeliverable",
    "TransObject",
]
