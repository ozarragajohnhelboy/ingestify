const KEY = "alg-report-saved";

/** Refresh open All Flow views, including views in another tab of this application. */
export function announceAlgReportSaved(projectId) {
  const change = { projectId: String(projectId).trim(), savedAt: Date.now() };
  window.dispatchEvent(new CustomEvent(KEY, { detail: change }));
  try { localStorage.setItem(KEY, JSON.stringify(change)); } catch { /* Same-tab refresh still works. */ }
}

export function onAlgReportSaved(projectId, refresh) {
  const accept = (change) => { if (change?.projectId === String(projectId).trim()) refresh(); };
  const local = (event) => accept(event.detail);
  const remote = (event) => {
    if (event.key !== KEY) return;
    try { accept(JSON.parse(event.newValue)); } catch { /* Ignore malformed storage events. */ }
  };
  window.addEventListener(KEY, local);
  window.addEventListener("storage", remote);
  return () => {
    window.removeEventListener(KEY, local);
    window.removeEventListener("storage", remote);
  };
}
