/**
 * Named spreadsheet export CSV. Default "{project} {study} all flow version {n}.csv".
 * Version numbers live in sessionStorage.
 */

import { csvDownloadName } from "./allFlowExport.js";

const VERSION_PREFIX = "bt-allflow-export-version:";

function versionStore(projectId, study) {
  const id = String(projectId || "").trim();
  const studyKey = String(study || "").trim().toUpperCase() || "TMC";
  if (!id || typeof sessionStorage === "undefined") return null;
  return { id: `${VERSION_PREFIX}${id}:${studyKey}`, store: sessionStorage };
}

export function versionStudyLabel(atrStudy) {
  return atrStudy ? "ATR" : "TMC";
}

/** Next version number for this project + study in this tab. */
export function peekExportVersion(projectId, study) {
  const target = versionStore(projectId, study);
  if (!target) return 1;
  const current = Number(target.store.getItem(target.id));
  return Number.isFinite(current) && current >= 0 ? current + 1 : 1;
}

export function bumpExportVersion(projectId, study) {
  const next = peekExportVersion(projectId, study);
  const target = versionStore(projectId, study);
  if (target) {
    try {
      target.store.setItem(target.id, String(next));
    } catch {
      // Quota: the download still works; the next default may repeat.
    }
  }
  return next;
}

/** True after this project + study has downloaded at least one version CSV in this tab. */
export function hasExportedVersion(projectId, study) {
  const target = versionStore(projectId, study);
  if (!target) return false;
  const current = Number(target.store.getItem(target.id));
  return Number.isFinite(current) && current >= 1;
}

export function defaultVersionFilename(projectId, study, version) {
  const project = String(projectId || "").trim() || "project";
  const studyLabel = String(study || "TMC").trim() || "TMC";
  const number = Number(version) > 0 ? Number(version) : 1;
  return csvDownloadName(`${project} ${studyLabel} all flow version ${number}`);
}

export function downloadCsv(filename, text) {
  const name = csvDownloadName(filename);
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return name;
}
