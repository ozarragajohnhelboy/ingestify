from __future__ import annotations

import logging
import re
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.config import get_settings
from app.rate_limit import limiter
from app.services.gcs_client import get_gcs_client

router = APIRouter(prefix="/api/gcs", tags=["gcs"])
logger = logging.getLogger(__name__)

_CUSTOM_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_.-]+$")

_rl = get_settings()
_RL_GCS_BROWSE = f"{_rl.rate_limit_gcs_browse_per_min}/minute"
_RL_GCS_RESOLVE = f"{_rl.rate_limit_gcs_resolve_per_min}/minute"


def _normalize_moved_from_prefix(settings) -> str:
    p = settings.gcs_moved_from_prefix.strip().replace("\\", "/")
    if not p.endswith("/"):
        p += "/"
    return p


class ObjectEntry(BaseModel):
    name: str
    size_bytes: int = 0


class TrjFolderSummary(BaseModel):
    valid_trj_count: int = 0
    invalid_trj_count: int = 0


class GcsBrowseResponse(BaseModel):
    bucket: str
    prefix: str = Field(description="Listing prefix used (virtual folder)")
    delimiter: str
    folders: list[str] = Field(description="Child prefixes ending with /")
    objects: list[ObjectEntry] = Field(description="Files directly under this prefix")
    folder_trj_summary: dict[str, TrjFolderSummary] = Field(default_factory=dict)


class GcsFolderSearchResponse(BaseModel):
    bucket: str
    query: str
    prefix: str = Field(default="", description="Listing prefix that was searched")
    folders: list[str] = Field(description="Matching prefixes ending with /")
    folder_trj_summary: dict[str, TrjFolderSummary] = Field(default_factory=dict)


class ResolveCustomIdResponse(BaseModel):
    """Resolve a custom folder id (e.g. 164164) under moved-from-storage/<project>/..."""

    status: Literal["ok", "not_found", "ambiguous"]
    custom_id: str
    resolved_prefix: str | None = Field(
        default=None,
        description="GCS prefix (with trailing slash) where uploads should go",
    )
    matches: list[str] = Field(default_factory=list, description="All matching prefixes when ambiguous")


def _normalize_prefix(prefix: str, delimiter: str) -> str:
    p = prefix.strip().replace("\\", "/").lstrip("/")
    if not p:
        return ""
    if delimiter and not p.endswith("/"):
        return p.rstrip("/") + "/"
    return p


def _with_trailing_slash(prefix: str) -> str:
    p = prefix.strip().replace("\\", "/").strip("/")
    return f"{p}/" if p else ""


def _prefix_depth(prefix: str) -> int:
    return len([p for p in str(prefix or "").replace("\\", "/").split("/") if p])


def _folder_label(prefix: str) -> str:
    parts = [p for p in str(prefix or "").replace("\\", "/").split("/") if p]
    return parts[-1] if parts else ""


def _matches_folder_query(prefix: str, query: str) -> bool:
    q = query.strip().lower()
    if not q:
        return False
    return q in prefix.lower() or q in _folder_label(prefix).lower()


def _matches_child_folder_query(parent_prefix: str, child_prefix: str, query: str) -> bool:
    q = query.strip().lower()
    if not q:
        return False

    parent = _with_trailing_slash(parent_prefix)
    child = _with_trailing_slash(child_prefix)
    relative = child[len(parent):] if parent and child.startswith(parent) else child
    return q in relative.lower() or q in _folder_label(child).lower()


def _child_prefixes(
    client,
    bucket_name: str,
    prefix: str,
    *,
    max_results: int = 2000,
) -> list[str]:
    iterator = client.list_blobs(
        bucket_name,
        prefix=prefix or None,
        delimiter="/",
        max_results=max_results,
    )
    list(iterator)
    return sorted(str(p) for p in (iterator.prefixes or []))


def _trj_summaries_for_child_folders(
    client,
    bucket_name: str,
    parent_prefix: str,
    folders: list[str],
) -> dict[str, TrjFolderSummary]:
    folder_set = {_with_trailing_slash(folder) for folder in folders}
    if not folder_set:
        return {}

    parent = _with_trailing_slash(parent_prefix)
    summaries = {
        folder: TrjFolderSummary()
        for folder in folder_set
    }
    iterator = client.list_blobs(bucket_name, prefix=parent or None)
    for blob in iterator:
        name = str(getattr(blob, "name", "") or "")
        if not name.lower().endswith(".trj") or not name.startswith(parent):
            continue

        rest = name[len(parent):]
        child = rest.split("/", 1)[0] if rest else ""
        if not child:
            continue

        child_prefix = f"{parent}{child}/"
        summary = summaries.get(child_prefix)
        if summary is None:
            continue

        if int(getattr(blob, "size", 0) or 0) <= 0:
            summary.invalid_trj_count += 1
        else:
            summary.valid_trj_count += 1

    return {
        folder: summary
        for folder, summary in summaries.items()
        if summary.valid_trj_count or summary.invalid_trj_count
    }


def _search_child_folders(
    client,
    bucket_name: str,
    prefix: str,
    query: str,
    *,
    max_results: int = 2000,
) -> list[str]:
    return sorted(
        {
            _with_trailing_slash(folder)
            for folder in _child_prefixes(client, bucket_name, prefix, max_results=max_results)
            if _matches_child_folder_query(prefix, folder, query)
        }
    )


@router.get("/browse", response_model=GcsBrowseResponse)
@limiter.limit(_RL_GCS_BROWSE)
def browse_bucket(
    request: Request,
    prefix: str = Query("", description="Path inside the bucket, e.g. moved-from-storage/ or moved-from-storage/26-040072/"),
    delimiter: str = Query("/", description="Use / for folder-style listing; empty for flat prefix scan"),
    max_results: int = Query(1000, ge=1, le=5000),
    include_trj_summary: bool = Query(False, description="When true, count .trj files under each child folder."),
) -> GcsBrowseResponse:
    """List one level of folders and files in the configured bucket (emulator or production)."""
    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    norm_prefix = _normalize_prefix(prefix, delimiter)

    if ".." in norm_prefix.split("/"):
        raise HTTPException(status_code=400, detail="Invalid prefix")

    try:
        client = get_gcs_client()
        delim = delimiter if delimiter else None
        iterator = client.list_blobs(
            bucket_name,
            prefix=norm_prefix or None,
            delimiter=delim,
            max_results=max_results,
        )
        page_blobs = list(iterator)
        raw_prefixes = iterator.prefixes or []
        folders = sorted(str(p) for p in raw_prefixes)

        objects = [
            ObjectEntry(name=b.name, size_bytes=int(b.size or 0))
            for b in page_blobs
        ]
        objects.sort(key=lambda o: o.name)

        return GcsBrowseResponse(
            bucket=bucket_name,
            prefix=norm_prefix,
            delimiter=delimiter or "",
            folders=folders,
            objects=objects,
            folder_trj_summary=(
                _trj_summaries_for_child_folders(client, bucket_name, norm_prefix, folders)
                if include_trj_summary and _prefix_depth(norm_prefix) >= 2
                else {}
            ),
        )
    except Exception as exc:
        logger.exception("browse_bucket failed")
        raise HTTPException(status_code=502, detail=f"GCS list failed: {exc}") from exc


@router.get("/search-trj-folders", response_model=GcsFolderSearchResponse)
@limiter.limit(_RL_GCS_BROWSE)
def search_trj_folders(
    request: Request,
    query: str = Query(..., min_length=1, max_length=256),
    prefix: str | None = Query(
        None,
        description="When provided, search only direct child folders under this prefix.",
    ),
    max_results: int = Query(2000, ge=1, le=5000),
) -> GcsFolderSearchResponse:
    """
    Search project-level TRJ folders across the bucket layouts used by the source data.

    When ``prefix`` is provided, search is scoped to direct child folders of that prefix.

    Indexed levels:
    - ALG Improvements (DO NOT DELETE)/<project>/
    - high-priority/<date>/<project>/
    - moved-from-storage/<project>/
    """
    q = query.strip()
    if not q:
        raise HTTPException(status_code=400, detail="Search query is required.")

    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    moved_from = _normalize_moved_from_prefix(settings)
    norm_prefix = _normalize_prefix(prefix or "", "/") if prefix is not None else ""

    if prefix is not None and ".." in norm_prefix.split("/"):
        raise HTTPException(status_code=400, detail="Invalid prefix")

    try:
        client = get_gcs_client()
        if prefix is not None:
            return GcsFolderSearchResponse(
                bucket=bucket_name,
                query=q,
                prefix=norm_prefix,
                folders=_search_child_folders(client, bucket_name, norm_prefix, q, max_results=max_results),
                folder_trj_summary={},
            )

        candidates: list[str] = []

        candidates.extend(_child_prefixes(client, bucket_name, "ALG Improvements (DO NOT DELETE)/"))
        candidates.extend(_child_prefixes(client, bucket_name, moved_from))

        for date_prefix in _child_prefixes(client, bucket_name, "high-priority/"):
            candidates.extend(_child_prefixes(client, bucket_name, date_prefix))

        matches = sorted(
            {
                _with_trailing_slash(prefix)
                for prefix in candidates
                if _matches_folder_query(prefix, q)
            }
        )

        return GcsFolderSearchResponse(
            bucket=bucket_name,
            query=q,
            prefix="",
            folders=matches,
            folder_trj_summary={},
        )
    except Exception as exc:
        logger.exception("search_trj_folders failed")
        raise HTTPException(status_code=502, detail=f"GCS folder search failed: {exc}") from exc


@router.get("/resolve-custom-id", response_model=ResolveCustomIdResponse)
@limiter.limit(_RL_GCS_RESOLVE)
def resolve_custom_id(
    request: Request,
    custom_id: str = Query(
        ...,
        min_length=1,
        max_length=256,
        description="Folder name to find under each project inside moved-from-storage (e.g. 164164)",
    ),
) -> ResolveCustomIdResponse:
    """
    Find `moved-from-storage/<project>/<custom_id>/` in the bucket.

    Only **direct** children of each project folder are considered (same layout as the emulator).
    """
    cid = custom_id.strip()
    if not _CUSTOM_ID_PATTERN.fullmatch(cid):
        raise HTTPException(
            status_code=400,
            detail="Custom id may only contain letters, digits, dot, underscore, and hyphen.",
        )

    settings = get_settings()
    bucket_name = settings.gcs_bucket_name
    base = _normalize_moved_from_prefix(settings)

    try:
        client = get_gcs_client()
        it = client.list_blobs(bucket_name, prefix=base, delimiter="/", max_results=2000)
        list(it)
        project_prefixes = sorted(str(p) for p in (it.prefixes or []))

        matches: list[str] = []
        for proj_prefix in project_prefixes:
            it2 = client.list_blobs(bucket_name, prefix=proj_prefix, delimiter="/", max_results=2000)
            list(it2)
            for child in it2.prefixes or []:
                child = str(child)
                if not child.startswith(proj_prefix):
                    continue
                tail = child[len(proj_prefix) :].strip("/")
                first_segment = tail.split("/")[0] if tail else ""
                if first_segment == cid:
                    matches.append(child if child.endswith("/") else child + "/")

        matches = sorted(set(matches))

        if not matches:
            return ResolveCustomIdResponse(status="not_found", custom_id=cid, matches=[])
        if len(matches) > 1:
            return ResolveCustomIdResponse(status="ambiguous", custom_id=cid, matches=matches)
        resolved = matches[0]
        if not resolved.endswith("/"):
            resolved += "/"
        return ResolveCustomIdResponse(status="ok", custom_id=cid, resolved_prefix=resolved, matches=matches)

    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("resolve_custom_id failed")
        raise HTTPException(status_code=502, detail=f"GCS resolve failed: {exc}") from exc
