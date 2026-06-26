import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine
from app.services.async_job_indexes import ensure_async_job_indexes
from app.services.rabbitmq_client import ensure_topology_online
from app.services.vehicle_type_seed import ensure_vehicle_types_ready
from app.trj.ingestify.runtime import start_ingestify_runtime, stop_ingestify_runtime
from app.middleware.proxy_auth import ProxyAuthMiddleware
from app.middleware.ntlm_auth import PurePythonNtlmMiddleware
from app.middleware.jwt_auth import JwtAuthMiddleware
from app.rate_limit import limiter
from app.routers import gcs_list, jobs, metrocount, ops, trj_ingest, upload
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
    if settings.async_jobs_enabled:
        try:
            ensure_topology_online()
            logger.info("Startup: RabbitMQ topology initialized")
        except Exception as exc:
            logger.warning("Startup: RabbitMQ topology init skipped: %s", exc)

    db_ok = bool((settings.database_url or "").strip())
    if db_ok:
        engine = get_engine()
        if engine is not None:
            try:
                with engine.begin() as conn:
                    conn.execute(text("SET LOCAL lock_timeout = '5s'"))
                    conn.execute(text("SET LOCAL statement_timeout = '15s'"))
                    created_indexes = ensure_async_job_indexes(conn)
                    seeded = ensure_vehicle_types_ready(conn)
                logger.info("Startup: ensured %d async-job index(es)", created_indexes)
                if seeded:
                    logger.info("Startup: seeded %d dim_vehicle_type row(s)", seeded)
            except Exception as exc:
                logger.warning("Startup: dim_vehicle_type seed skipped: %s", exc)
        logger.info("BT Upload App startup — database plotting enabled")
    else:
        logger.warning(
            "BT Upload App startup — database plotting DISABLED "
            "(set DATABASE_URL or GCS_KEY_FILE + DB_SECRET_NAME for Docker)"
        )

    app.state.ingestify_runtime = None
    app.state.ingestify_startup_error = None
    if db_ok:
        start_ingestify_runtime(app)

    yield

    stop_ingestify_runtime(app)
    logger.info("BT Upload App shutdown")


app = FastAPI(
    title="BT Upload App API",
    description="Upload full folder contents to GCS (emulator or production).",
    version="1.0.0",
    lifespan=lifespan,
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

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
app.include_router(gcs_list.router)
app.include_router(metrocount.router)
app.include_router(trj_ingest.router)
app.include_router(jobs.router)
app.include_router(ops.router)
app.include_router(ad_router.router)


@app.get("/health", tags=["health"])
@app.get("/api/health", tags=["health"])
async def health_check():
    return {
        "status": "ok",
        "service": "bt-upload-app",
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
