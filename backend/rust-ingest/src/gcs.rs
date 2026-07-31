//! Download files from Google Cloud Storage (or the local emulator).
//!
//! Two modes, matching Python's `get_gcs_client()`:
//! - production → real GCS with service-account credentials
//! - anything else → HTTP call to the fake-gcs emulator (no auth)
//!
//! Built once per bucket and reused for every job in this process.

use anyhow::{bail, Context, Result};
use bytes::Bytes;
use object_store::gcp::GoogleCloudStorageBuilder;
use object_store::{path::Path as ObjectPath, ObjectStore};
use std::sync::Arc;

pub enum GcsClient {
    /// Real Google Cloud Storage.
    Cloud(Arc<dyn ObjectStore>),
    /// Local/dev emulator (fake-gcs-server).
    Emulator {
        http: reqwest::Client,
        base_url: String,
        bucket: String,
    },
}

/// True when this process should target the emulator, mirroring
/// `settings.gcs_env` in `backend/app/config.py` (`GCS_ENV`, default
/// `"emulator"` — anything other than the literal `"production"` is treated
/// as emulator mode, same as Python).
fn uses_emulator() -> bool {
    let gcs_env = std::env::var("GCS_ENV").unwrap_or_default();
    !gcs_env.trim().eq_ignore_ascii_case("production")
}

fn normalize_emulator_host(host: &str) -> String {
    let host = host.trim().trim_end_matches('/');
    if host.starts_with("http://") || host.starts_with("https://") {
        host.to_string()
    } else {
        format!("http://{host}")
    }
}

pub fn build_store(bucket: &str) -> Result<GcsClient> {
    if uses_emulator() {
        let host = std::env::var("GCS_EMULATOR_HOST")
            .context("GCS_ENV is not \"production\" (emulator mode) but GCS_EMULATOR_HOST is not set")?;
        let http = reqwest::Client::builder()
            .build()
            .context("failed to build emulator HTTP client")?;
        return Ok(GcsClient::Emulator {
            http,
            base_url: normalize_emulator_host(&host),
            bucket: bucket.to_string(),
        });
    }

    let store = GoogleCloudStorageBuilder::from_env()
        .with_bucket_name(bucket)
        .build()
        .context("failed to build GCS client from environment credentials")?;
    Ok(GcsClient::Cloud(Arc::new(store)))
}

pub async fn fetch_object(client: &GcsClient, object_name: &str) -> Result<Bytes> {
    match client {
        GcsClient::Cloud(store) => {
            let path = ObjectPath::from(object_name);
            let result = store
                .get(&path)
                .await
                .with_context(|| format!("GCS get failed for {object_name}"))?;
            result
                .bytes()
                .await
                .context("failed to read GCS object body")
        }
        GcsClient::Emulator {
            http,
            base_url,
            bucket,
        } => {
            let encoded_object = percent_encode_path_segment(object_name);
            let url = format!("{base_url}/storage/v1/b/{bucket}/o/{encoded_object}?alt=media");
            let response = http
                .get(&url)
                .send()
                .await
                .with_context(|| format!("emulator GCS request failed for {object_name}"))?;
            let status = response.status();
            if !status.is_success() {
                bail!("emulator GCS get failed for {object_name}: HTTP {status}");
            }
            response
                .bytes()
                .await
                .context("failed to read emulator GCS response body")
        }
    }
}

/// Percent-encodes a GCS object name as a single opaque path segment (the
/// JSON API `/o/{object}` form requires `/` itself to be encoded as `%2F`,
/// unlike a normal URL path).
fn percent_encode_path_segment(name: &str) -> String {
    let mut out = String::with_capacity(name.len() + 8);
    for byte in name.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}
