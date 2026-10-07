//! Optional Python parity extract when `RUST_DELIVERABLE_ALLOW_PYTHON=1`.
//!
//! Spawns `python -m app.services.rust_deliverable_extract_cli` with the same
//! job envelope the worker receives.

use std::io::Write;
use std::process::{Command, Stdio};

use serde_json::json;

use crate::job::{DeliverableExtractJob, IngestResult};

pub fn allow_python_fallback() -> bool {
    std::env::var("RUST_DELIVERABLE_ALLOW_PYTHON")
        .ok()
        .as_deref()
        == Some("1")
}

pub fn extract_via_python(job: &DeliverableExtractJob) -> Result<IngestResult, String> {
    let module = if job.python_module.trim().is_empty() {
        "app.services.rust_deliverable_extract_cli"
    } else {
        job.python_module.as_str()
    };
    let python = std::env::var("PYTHON").unwrap_or_else(|_| "python".to_string());
    let job_line = json!({
        "filename": job.filename,
        "payload_b64": job.payload_b64,
        "project_hint": job.project_hint,
        "deliv_type_override": job.deliv_type_override,
        "extractor_hints": job.extractor_hints,
    });
    let mut child = Command::new(&python)
        .arg("-m")
        .arg(module)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("spawn python deliverable CLI ({python} -m {module}): {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let line = format!("{job_line}\n");
        stdin
            .write_all(line.as_bytes())
            .map_err(|e| format!("write job to python CLI: {e}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("wait on python CLI: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "python deliverable CLI exited {}: {}",
            output.status,
            stderr.trim()
        ));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout.lines().next().unwrap_or("").trim();
    let payload: serde_json::Value =
        serde_json::from_str(line).map_err(|e| format!("parse python CLI json: {e}"))?;
    if payload.get("status").and_then(|v| v.as_str()) == Some("error") {
        return Err(payload
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("python extract failed")
            .to_string());
    }
    if payload.get("status").and_then(|v| v.as_str()) != Some("ok") {
        return Err("python CLI returned unexpected status".into());
    }
    let dataset = payload.get("dataset").cloned();
    let confidence = payload
        .get("confidence")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let extractor_id = payload
        .get("extractor_id")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let object_rows = dataset
        .as_ref()
        .and_then(|d| d.get("observations"))
        .and_then(|v| v.as_array())
        .map(|a| a.len() as u32)
        .unwrap_or(0);
    Ok(IngestResult::Ok {
        trans_id: extractor_id.clone(),
        header_rows: 0,
        job_rows: 0,
        object_rows,
        confidence: Some(confidence),
        extractor_id: Some(extractor_id),
        dataset,
        engine: Some("python_parity".into()),
    })
}
