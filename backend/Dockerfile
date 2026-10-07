# Build the Rust ingest-worker for Linux, then copy it into the Python image.
# (A Windows .exe from your laptop cannot run in this Linux container.)
FROM rust:1-slim-bookworm AS rust-builder
WORKDIR /build
COPY rust-ingest ./rust-ingest
# Config JSON is embedded at compile time (registry.rs include_dir!).
COPY app/ingest/extractors/configs ./app/ingest/extractors/configs
RUN cargo build --release --manifest-path rust-ingest/Cargo.toml

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY tests ./tests
COPY scripts ./scripts

# Always ship the Rust helper. Defaults are also set in app/ingest_config.py
# so deployed servers need no Rust lines in .env.
COPY --from=rust-builder /build/rust-ingest/target/release/ingest-worker /usr/local/bin/ingest-worker
ENV RUST_INGEST_BIN=/usr/local/bin/ingest-worker
ENV TRJ_RUST_INGEST_ENABLED=true
ENV DELIVERABLE_RUST_EXTRACT_ENABLED=false

RUN groupadd --system appuser \
    && useradd --system --gid appuser --home-dir /app --no-create-home appuser \
    && chown -R appuser:appuser /app

EXPOSE 8000

USER appuser

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
