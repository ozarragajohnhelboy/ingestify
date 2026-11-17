from __future__ import annotations

import base64
import json
import logging
import re
import zlib
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.config import get_settings
from app.rate_limit import limiter
from app.services.gcs_client import get_gcs_client
from app.text_chars import is_custom_id

router = APIRouter(prefix="/api/gcs", tags=["gcs"])
logger = logging.getLogger(__name__)
_TRJ_PROJECT_FOLDER_RE = re.compile(r"(?<![A-Za-z0-9])[A-Za-z0-9]{2}-[A-Za-z0-9]{6}(?:-\d{1,4})?(?![A-Za-z0-9])", re.IGNORECASE)

_rl = get_settings()
_RL_GCS_BROWSE = f"{_rl.rate_limit_gcs_browse_per_min}/minute"
_RL_GCS_SEARCH = f"{_rl.rate_limit_gcs_search_per_min}/minute"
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


class TrjPathSearchMatch(BaseModel):
    kind: Literal["folder"]
    name: str
    path: str


class TrjPathSearchPage(BaseModel):
    prefix: str
    query: str
    matches: list[TrjPathSearchMatch] = Field(default_factory=list)
    next_page_token: str | None = None


class TrjPathSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=256)
    prefix: str = Field("", max_length=1024)
    page_token: str | None = Field(None, max_length=16384)
    page_size: int = Field(1000, ge=1, le=1000)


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


def _is_trj_project_folder(folder_name: str) -> bool:
    return bool(_TRJ_PROJECT_FOLDER_RE.search(str(folder_name or "")))


def _encode_trj_search_cursor(cursor: dict) -> str:
    payload = json.dumps(cursor, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(zlib.compress(payload)).decode("ascii").rstrip("=")


def _decode_trj_search_cursor(token: str) -> dict:
    try:
        padded = token + ("=" * (-len(token) % 4))
        value = json.loads(zlib.decompress(base64.urlsafe_b64decode(padded)).decode("utf-8"))
    except (ValueError, TypeError, zlib.error, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid search page token") from exc
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="Invalid search page token")
    return value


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


@router.post("/search-trj-paths", response_model=TrjPathSearchPage)
@limiter.limit(_RL_GCS_SEARCH)
def search_trj_paths(
    request: Request,
    payload: TrjPathSearchRequest,
) -> TrjPathSearchPage:
    """Search folders recursively, stopping at project folders."""
    query = payload.query
    prefix = payload.prefix
    page_token = payload.page_token
    page_size = payload.page_size
    q = query.strip().casefold()
    if not q:
        raise HTTPException(status_code=400, detail="Search query is required.")

    norm_prefix = _normalize_prefix(prefix, "/")
    if ".." in norm_prefix.split("/"):
        raise HTTPException(status_code=400, detail="Invalid prefix")

    if page_token:
        cursor = _decode_trj_search_cursor(page_token)
        if cursor.get("root") != norm_prefix or cursor.get("query") != q:
            raise HTTPException(status_code=400, detail="Search page token does not match this search")
    else:
        # A search that starts inside a project stops at that project folder.
        # Return the project itself when it matches; never list its contents.
        prefix_parts = [part for part in norm_prefix.split("/") if part]
        project_index = next(
            (index for index, part in enumerate(prefix_parts) if _is_trj_project_folder(part)),
            None,
        )
        if project_index is not None:
            project_name = prefix_parts[project_index]
            project_path = f"{'/'.join(prefix_parts[:project_index + 1])}/"
            matches = (
                [TrjPathSearchMatch(kind="folder", name=project_name, path=project_path)]
                if q in project_name.casefold()
                else []
            )
            return TrjPathSearchPage(prefix=norm_prefix, query=q, matches=matches)
        cursor = {
            "root": norm_prefix,
            "query": q,
            "queue": [norm_prefix],
            "current_prefix": None,
            "gcs_page_token": None,
            "visited": [],
        }

    queue = cursor.get("queue")
    visited = cursor.get("visited")
    current_prefix = cursor.get("current_prefix")
    if (
        not isinstance(queue, list)
        or not all(isinstance(item, str) for item in queue)
        or not isinstance(visited, list)
        or not all(isinstance(item, str) for item in visited)
        or (current_prefix is not None and not isinstance(current_prefix, str))
    ):
        raise HTTPException(status_code=400, detail="Invalid search page token")

    def is_within_search_root(value: str) -> bool:
        return (not norm_prefix or value.startswith(norm_prefix)) and ".." not in value.split("/")

    if any(not is_within_search_root(item) for item in queue + visited):
        raise HTTPException(status_code=400, detail="Invalid search page token")
    if current_prefix is not None and not is_within_search_root(current_prefix):
        raise HTTPException(status_code=400, detail="Invalid search page token")

    settings = get_settings()
    try:
        client = get_gcs_client()
        matches: dict[tuple[str, str], TrjPathSearchMatch] = {}
        pages_scanned = 0
        max_pages_per_response = 12
        while pages_scanned < max_pages_per_response:
            if current_prefix is None:
                if not queue:
                    break
                current_prefix = queue.pop(0)
                if current_prefix in visited:
                    current_prefix = None
                    continue
                visited.append(current_prefix)
                cursor["gcs_page_token"] = None

            list_kwargs = {
                "prefix": current_prefix or None,
                "delimiter": "/",
                "page_size": page_size,
            }
            gcs_page_token = cursor.get("gcs_page_token")
            if gcs_page_token:
                list_kwargs["page_token"] = gcs_page_token
            iterator = client.list_blobs(settings.gcs_bucket_name, **list_kwargs)
            next(iter(iterator.pages), None)
            pages_scanned += 1

            child_prefixes = sorted(str(value) for value in (iterator.prefixes or []))
            for child_prefix in child_prefixes:
                if current_prefix and not child_prefix.startswith(current_prefix):
                    continue
                relative = child_prefix[len(current_prefix or ""):].strip("/")
                folder_name = relative.split("/", 1)[0] if relative else ""
                if not folder_name or folder_name.casefold() == "trajectories_fixed":
                    continue
                if "/" in relative:
                    child_prefix = f"{current_prefix or ''}{folder_name}/"
                if _is_trj_project_folder(folder_name):
                    if q in folder_name.casefold():
                        matches[("folder", child_prefix)] = TrjPathSearchMatch(
                            kind="folder",
                            name=folder_name,
                            path=child_prefix,
                        )
                    continue

                if q in folder_name.casefold():
                    matches[("folder", child_prefix)] = TrjPathSearchMatch(
                        kind="folder",
                        name=folder_name,
                        path=child_prefix,
                    )
                if child_prefix not in visited and child_prefix != current_prefix and child_prefix not in queue:
                    queue.append(child_prefix)

            next_gcs_page_token = iterator.next_page_token
            if next_gcs_page_token:
                cursor["gcs_page_token"] = next_gcs_page_token
            else:
                current_prefix = None
                cursor["current_prefix"] = None
                cursor["gcs_page_token"] = None
            cursor["current_prefix"] = current_prefix
            if matches:
                break

        has_more = current_prefix is not None or bool(queue)

        return TrjPathSearchPage(
            prefix=norm_prefix,
            query=q,
            matches=list(matches.values()),
            next_page_token=_encode_trj_search_cursor(cursor) if has_more else None,
        )
    except Exception as exc:
        logger.exception("search_trj_paths failed")
        raise HTTPException(status_code=502, detail=f"TRJ path search failed: {exc}") from exc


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
    if not is_custom_id(cid):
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
