#!/usr/bin/env python3
"""Mint a Bearer JWT for manual Pub/Sub push testing (Postman, curl)."""
from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Pub/Sub push Bearer token for Postman")
    parser.add_argument("--audience", required=True, help="GCS_PUBSUB_PUSH_AUDIENCE")
    parser.add_argument(
        "--key-file",
        default=(os.environ.get("GCS_KEY_FILE") or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip(),
        help="Service account JSON key path",
    )
    args = parser.parse_args()

    audience = args.audience.strip()
    key_file = Path(args.key_file)
    if not key_file.is_file():
        raise SystemExit(f"Service account key not found: {key_file}")

    from google.auth.transport.requests import Request
    from google.oauth2 import service_account

    credentials = service_account.IDTokenCredentials.from_service_account_file(
        str(key_file),
        target_audience=audience,
    )
    credentials.refresh(Request())
    token = credentials.token
    if not token:
        raise SystemExit("Failed to obtain ID token")

    sa_email = getattr(credentials, "service_account_email", None) or "unknown"
    print(f"service_account={sa_email}", file=sys.stderr)
    print(f"audience={audience}", file=sys.stderr)
    if credentials.expiry:
        print(f"expires_in_seconds={credentials.expiry.timestamp() - time.time():.0f}", file=sys.stderr)
    print(token)


if __name__ == "__main__":
    main()
