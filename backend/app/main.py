import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.config import get_settings
from app.middleware.correlation import CorrelationIdMiddleware
from app.rate_limit import limiter
from app.routers import gcs_list, metrocount, upload

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

settings = get_settings()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("BT Upload App startup")
    yield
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
    expose_headers=["X-Request-ID"],
)

app.add_middleware(CorrelationIdMiddleware)

app.include_router(upload.router)
app.include_router(gcs_list.router)
app.include_router(metrocount.router)


@app.get("/health", tags=["health"])
async def health_check():
    return {"status": "ok", "service": "bt-upload-app"}
