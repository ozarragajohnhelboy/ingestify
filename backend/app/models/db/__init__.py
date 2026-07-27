from app.models.db.cfg_template_asset import GeneratorTemplateAsset
from app.models.db.count_data import (
    DelivAsset,
    DelivJobTrans,
    DelivSupplemental,
    DelivTransObject,
    DimStudy,
    FactCountObservation,
)
from app.models.db.dim_client_info import DimClientInfo
from app.models.db.dim_job_trans import DimJobTrans
from app.models.db.dim_loc import DimLoc
from app.models.db.dim_proj import DimProj
from app.models.db.dim_proj_date import DimProjDate
from app.models.db.dim_vehicle_type import DimVehicleType
from app.models.db.dim_zone import DimZone
from app.models.db.tbl_job_trans import JobTrans
from app.models.db.tbl_proj_details import ProjDetails
from app.models.db.tbl_trans_object import TransObject

# Back-compat alias: deliverable ingest headers use shared dim_job_trans.
IngestLog = DimJobTrans

__all__ = [
    "DelivAsset",
    "DelivJobTrans",
    "DelivSupplemental",
    "DelivTransObject",
    "DimClientInfo",
    "DimJobTrans",
    "DimLoc",
    "DimProj",
    "DimProjDate",
    "DimStudy",
    "DimVehicleType",
    "DimZone",
    "FactCountObservation",
    "GeneratorTemplateAsset",
    "IngestLog",
    "JobTrans",
    "ProjDetails",
    "TransObject",
]
