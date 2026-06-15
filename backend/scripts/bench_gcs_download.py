"""Benchmark GCS download throughput at varying concurrency.

Purpose: prove whether the TRJ read stage is latency-bound (scales with
concurrency) and how much running *in the bucket's region* helps. Run it once
on-prem and once on a VM in the bucket's region, then compare files/s.

Auth: uses Application Default Credentials by default (attach a service account
with Storage Object Viewer to the VM, or set GOOGLE_APPLICATION_CREDENTIALS).
Pass --key to use a service-account JSON explicitly.

Examples:
  # On the GCP VM (ADC from the attached service account):
  python bench_gcs_download.py \
      --bucket ndsdata-video-auto-processing \
      --prefix "moved-from-storage/ALG WW11 Green 7 Days Part 1/"

  # On-prem with an explicit key file:
  python bench_gcs_download.py --bucket ... --prefix ... \
      --key C:\\path\\to\\key.json
"""
from __future__ import annotations

import argparse
import time
from concurrent.futures import ThreadPoolExecutor

from google.cloud import storage
from requests.adapters import HTTPAdapter


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--prefix", required=True, help="object name prefix (e.g. 'moved-from-storage/<folder>/')")
    ap.add_argument("--suffix", default=".trj", help="only benchmark objects with this suffix (default .trj)")
    ap.add_argument("--sample", type=int, default=400, help="number of files to download per pass")
    ap.add_argument("--project", default=None, help="GCP project id (optional)")
    ap.add_argument("--key", default=None, help="service-account JSON path; omit to use ADC")
    ap.add_argument(
        "--concurrencies",
        default="1,16,64,128,256",
        help="comma-separated thread counts to test",
    )
    args = ap.parse_args()

    levels = [int(x) for x in str(args.concurrencies).split(",") if x.strip()]
    pool = max(levels) + 8

    if args.key:
        from google.oauth2 import service_account

        creds = service_account.Credentials.from_service_account_file(args.key)
        client = storage.Client(project=args.project, credentials=creds)
    else:
        client = storage.Client(project=args.project)

    # Make sure the HTTP connection pool is never the bottleneck.
    adapter = HTTPAdapter(pool_connections=pool, pool_maxsize=pool)
    client._http.mount("https://", adapter)
    client._http.mount("http://", adapter)

    suffix = args.suffix.lower()
    print(f"listing up to {args.sample} '{suffix}' objects under {args.prefix} ...")
    blobs = []
    for blob in client.list_blobs(args.bucket, prefix=args.prefix):
        if str(blob.name).lower().endswith(suffix):
            blobs.append(blob)
            if len(blobs) >= args.sample:
                break
    if not blobs:
        print("no matching objects found")
        return 1
    total_bytes = sum(int(b.size or 0) for b in blobs)
    print(f"sample: {len(blobs)} files, {total_bytes/1e6:.1f} MB, avg {total_bytes/len(blobs)/1024:.1f} KB\n")

    def dl(blob) -> int:
        return len(blob.download_as_bytes())

    print(f"{'concurrency':>11}  {'seconds':>8}  {'files/s':>9}  {'MB/s':>7}")
    for workers in levels:
        t0 = time.perf_counter()
        with ThreadPoolExecutor(max_workers=workers) as ex:
            list(ex.map(dl, blobs))
        secs = time.perf_counter() - t0
        print(f"{workers:>11}  {secs:>8.1f}  {len(blobs)/secs:>9.1f}  {total_bytes/1e6/secs:>7.2f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
