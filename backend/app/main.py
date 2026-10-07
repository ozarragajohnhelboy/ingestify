import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from starlette.exceptions import HTTPException as StarletteHTTPException

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.services.job_trans_indexes import ensure_job_trans_indexes
from app.services.vehicle_type_seed import ensure_vehicle_types_ready
from app.trj.ingestify.runtime import start_ingestify_runtime, stop_ingestify_runtime
from app.middleware.proxy_auth import ProxyAuthMiddleware
from app.middleware.ntlm_auth import PurePythonNtlmMiddleware
from app.middleware.jwt_auth import JwtAuthMiddleware
from app.rate_limit import limiter
from app.routers import gcs_list, metrocount, ops, trj_ingest, upload, deliverable
from app.routers import ad as ad_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

settings = get_settings()
logger = logging.getLogger(__name__)

_auth_method = (settings.auth_method or "proxy").strip().lower()
if _auth_method == "jwt":
    logger.info("Auth method: JWT (Express auth-server gateway)")
elif _auth_method == "ntlm":
    logger.info("Auth method: pure-Python NTLM (no Kerberos / no keytab)")
elif (settings.windows_user or "").strip():
    logger.warning("WINDOWS_USER is set — local dev identity (not for production)")


@asynccontextmanager
async def lifespan(app: FastAPI):
    db_ok = bool((settings.database_url or "").strip())
    if db_ok:
        engine = get_engine()
        if engine is not None:
            try:
                with engine.execution_options(isolation_level="AUTOCOMMIT").connect() as conn:
                    conn.execute(text("SET lock_timeout = '30s'"))
                    created_indexes = ensure_job_trans_indexes(conn, concurrent=True)
                logger.info("Startup: ensured %d job_trans index(es)", created_indexes)
            except Exception as exc:
                logger.warning("Startup: dim_job_trans indexes skipped: %s", exc)
            try:
                with engine.begin() as conn:
                    conn.execute(text("SET LOCAL lock_timeout = '5s'"))
                    conn.execute(text("SET LOCAL statement_timeout = '15s'"))
                    seeded = ensure_vehicle_types_ready(conn)
                if seeded:
                    logger.info("Startup: seeded %d dim_vehicle_type row(s)", seeded)
            except Exception as exc:
                logger.warning("Startup: dim_vehicle_type seed skipped: %s", exc)
        logger.info("Ingestify App startup — database plotting enabled")
    else:
        logger.warning(
            "Ingestify App startup — database plotting DISABLED "
            "(set DATABASE_URL or GCS_KEY_FILE + DB_SECRET_NAME for Docker)"
        )

    app.state.ingestify_runtime = None
    app.state.ingestify_startup_error = None
    if db_ok:
        start_ingestify_runtime(app)

    yield

    stop_ingestify_runtime(app)
    logger.info("Ingestify App shutdown")


app = FastAPI(
    title="Ingestify App API",
    description="Upload full folder contents to GCS (emulator or production).",
    version="1.0.0",
    lifespan=lifespan,
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Do not swallow framework HTTP / validation errors.
    if isinstance(exc, (HTTPException, StarletteHTTPException, RequestValidationError, RateLimitExceeded)):
        raise exc
    logger.exception("Unhandled error on %s", request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "An internal error occurred. The request was not processed."},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "X-Created-By"],
)

if _auth_method == "jwt":
    app.add_middleware(JwtAuthMiddleware)
elif _auth_method == "ntlm":
    app.add_middleware(PurePythonNtlmMiddleware)
else:
    app.add_middleware(ProxyAuthMiddleware)
app.include_router(upload.router)
app.include_router(deliverable.router)
app.include_router(gcs_list.router)
app.include_router(metrocount.router)
app.include_router(trj_ingest.router)
app.include_router(ops.router)
app.include_router(ad_router.router)


@app.get("/health", tags=["health"])
@app.get("/api/health", tags=["health"])
async def health_check():
    return {
        "status": "ok",
        "service": "ingestify-app",
        "auth_method": _auth_method,
        "database_plotting": bool((settings.database_url or "").strip()),
    }


@app.get("/health/db", tags=["health"])
async def health_db():
    """Check whether DB credentials resolved and PostgreSQL accepts a connection."""
    url = (settings.database_url or "").strip()
    out: dict = {
        "database_url_configured": bool(url),
        "db_secret_name_configured": bool((settings.db_secret_name or "").strip()),
        "gcs_key_file_configured": bool(
            (settings.gcs_key_file or "").strip() or (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
        ),
        "connected": False,
        "message": "",
    }
    if not url:
        out["message"] = (
            "No DATABASE_URL. Set DATABASE_URL in .env, or set GCS_KEY_FILE (service account JSON) "
            "so DB_SECRET_NAME can be read from Google Secret Manager inside Docker."
        )
        return out

    engine = get_engine()
    if engine is None:
        out["message"] = "DATABASE_URL is set but SQLAlchemy engine could not be created."
        return out

    try:
        with engine.begin() as conn:
            conn.execute(text("SELECT 1"))
            seeded = ensure_vehicle_types_ready(conn)
            count_row = conn.execute(text("SELECT COUNT(*) FROM dim_vehicle_type")).fetchone()
        out["connected"] = True
        out["dim_vehicle_type_count"] = int(count_row[0]) if count_row else 0
        out["dim_vehicle_type_seeded_now"] = seeded
        out["message"] = "Database connection OK."
    except Exception as exc:
        out["message"] = f"Connection failed: {type(exc).__name__}: {exc}"

    return out
