/** Download original MetroCount source text from dim_job_trans.payload. */
export async function exportMcRawFile({ transId, fileName, fileFormat, fetchRawFile }) {
  const resolvedId = String(transId || "").trim();
  if (!resolvedId) {
    throw new Error("No source file ID available for raw export.");
  }
  const payload = await fetchRawFile(resolvedId);
  const rawText = payload?.raw_text;
  if (!rawText) {
    throw new Error(`Raw source text is not available for ${fileName || resolvedId}.`);
  }
  downloadRawTextBlob({
    rawText,
    fileName: fileName || payload?.file_name || "metrocount",
    fileFormat,
  });
}

export function downloadRawTextBlob({ rawText, fileName, fileFormat }) {
  const safeName = String(fileName || "metrocount").trim().replace(/\.(txt|prn)$/i, "");
  const ext = fileFormat === "prn" ? ".prn" : ".txt";
  const downloadName = `${safeName}${ext}`;
  const blob = new Blob([rawText], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = downloadName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function resolveMcTransId(file) {
  if (!file) return null;
  return (
    file.transId
    || file.trans_id
    || file.source_trans_id
    || file.run_trans_id
    || (String(file.id || "").startsWith("mc-") ? String(file.id).slice(3) : null)
    || null
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Export multiple raw source files sequentially (one download per loc/direction). */
export async function exportMcRawFileBatch({ targets, fileFormat, fetchRawFile, onProgress }) {
  if (!targets.length) {
    throw new Error("No source files matched the current export scope.");
  }
  let exported = 0;
  for (const target of targets) {
    const transId = resolveMcTransId(target);
    if (!transId) continue;
    onProgress?.(exported + 1, targets.length, target);
    const payload = await fetchRawFile(transId);
    const rawText = payload?.raw_text;
    if (!rawText) continue;
    downloadRawTextBlob({
      rawText,
      fileName: target.downloadName || target.fileName || payload?.file_name || "metrocount",
      fileFormat,
    });
    exported += 1;
    await sleep(350);
  }
  if (exported === 0) {
    throw new Error("No raw source files could be downloaded for the selected scope.");
  }
  return exported;
}
