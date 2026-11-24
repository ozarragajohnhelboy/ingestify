import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AllFlowSheetModal } from "./AllFlowSheetModal.jsx";
import {
  EDIT_TAB_CLOSED,
  EDIT_TAB_DRAFT,
  EDIT_TAB_FOCUS,
  EDIT_TAB_INIT,
  EDIT_TAB_READY,
  leaveAllFlowEditTab,
  readAllFlowEditTabContext,
  requestEditTabSave,
  postEditTab,
  subscribeEditTab,
} from "../lib/allFlowEditTab.js";
import { getUploadTheme } from "../lib/uploadTheme.js";

const INIT_WAIT_MS = 2500;

function CloseTabButton({ onClick }) {
  return (
    <button
      type="button"
      aria-label="Close tab"
      title="Close tab"
      onClick={() => { void onClick(); }}
      className="absolute right-4 top-4 inline-flex items-center justify-center rounded-lg border border-slate-600 px-2.5 py-1.5 text-slate-200 shadow-sm"
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  );
}

/**
 * Standalone Edit data tab. Counts come from the All Flow tab over BroadcastChannel.
 */
export function AllFlowEditTabPage({ token }) {
  const urlCtx = useMemo(() => readAllFlowEditTabContext(), []);
  const [payload, setPayload] = useState(null);
  const [missing, setMissing] = useState(false);
  const gotInit = useRef(false);

  useEffect(() => {
    document.title = "Edit data";
    const stop = subscribeEditTab(token, (msg) => {
      if (msg?.type === EDIT_TAB_INIT) {
        gotInit.current = true;
        if (!msg.payload) {
          setMissing(true);
          return;
        }
        setPayload(msg.payload);
        setMissing(false);
        return;
      }
      if (msg?.type === EDIT_TAB_FOCUS) window.focus();
    });
    postEditTab(token, { type: EDIT_TAB_READY });
    const timer = window.setTimeout(() => {
      if (!gotInit.current) setMissing(true);
    }, INIT_WAIT_MS);
    const onPageHide = () => postEditTab(token, { type: EDIT_TAB_CLOSED });
    window.addEventListener("pagehide", onPageHide);
    return () => {
      stop();
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [token]);

  const leave = useCallback(() => {
    void leaveAllFlowEditTab(token, {
      projectId: payload?.projectId || urlCtx?.projectId || "",
      atrStudy: payload?.atrStudy ?? urlCtx?.atrStudy,
    });
  }, [payload, token, urlCtx]);

  const d = Boolean(payload?.d);
  const theme = useMemo(() => payload?.theme || getUploadTheme(d), [payload, d]);

  if (missing && !payload) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-[#070d1a] px-6 text-center text-sm text-slate-300">
        <CloseTabButton onClick={leave} />
        All Flow is not open. Close this tab to open All Flow for this project.
      </div>
    );
  }
  if (!payload) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-[#070d1a] text-sm text-slate-400">
        <CloseTabButton onClick={leave} />
        Opening Edit data…
      </div>
    );
  }

  return (
    <AllFlowSheetModal
      mode="tab"
      atrStudy={Boolean(payload.atrStudy)}
      tmcFilesBase={payload.tmcFilesBase}
      atrFilesBase={payload.atrFilesBase}
      savedEdits={payload.savedEdits}
      initialEdits={payload.initialEdits}
      initialLocKey={payload.locKey}
      initialSheetId={payload.sheetId}
      initialStudyIsAtr={payload.studyIsAtr}
      initialImportMatches={payload.importMatches}
      projectId={payload.projectId}
      versionStudy={payload.versionStudy}
      flowFilter={payload.flowFilter}
      onLiveChanges={(draft, importMatches) => {
        postEditTab(token, { type: EDIT_TAB_DRAFT, draft, importMatches });
      }}
      onSaveChanges={(draft, importMatches) => requestEditTabSave(token, draft, importMatches)}
      onClose={leave}
      d={d}
      theme={theme}
    />
  );
}

export default AllFlowEditTabPage;
