import { useCallback, useEffect, useMemo, useState } from "react";
import { BtUploadReviewModal } from "./components/BtUploadReviewModal.jsx";
import { BT_GCS_APPEND_ON_REUPLOAD } from "./lib/featureFlags.js";
import McUploadProgressPanel from "./components/McUploadProgressPanel.jsx";
import { ReloadConfirmModal } from "./components/ReloadConfirmModal.jsx";
import { AuthGate } from "./components/AuthGate.jsx";
import { ConfirmUploadModal } from "./components/ConfirmUploadModal.jsx";
import { MetrocountExistingModal } from "./components/MetrocountExistingModal.jsx";
import HomeUploadPage from "./components/HomeUploadPage.jsx";
import RawUploadStepProgress from "./components/RawUploadStepProgress.jsx";
import RawUploadWorkspace from "./components/RawUploadWorkspace.jsx";
import AppToolsSideNav from "./components/AppToolsSideNav.jsx";
import { ReturnHomeConfirmModal } from "./components/ReturnHomeConfirmModal.jsx";
import { BtAppFileSidebarProvider } from "./components/BtAppFileSidebar.jsx";
import TrjProcessConfirmModal from "./components/TrjProcessConfirmModal.jsx";
import TrjExistingConfirmModal from "./components/TrjExistingConfirmModal.jsx";
import TrjCancelConfirmModal from "./components/TrjCancelConfirmModal.jsx";
import DeliverableDuplicateConfirmModal from "./components/DeliverableDuplicateConfirmModal.jsx";
import { useTrjUpload } from "./hooks/TRJupload.js";
import { useDeliverableUpload } from "./hooks/useDeliverableUpload.js";
import { useBtUpload } from "./hooks/useBtUpload.js";
import { useReloadGuard } from "./hooks/useReloadGuard.js";
import {
  DATA_ANALYTICS_EXPLORER_ENABLED,
  DELIVERABLE_UPLOAD_ENABLED,
  SIDEBAR_NAV_RETAIN_PAGE_ENABLED,
  getEnabledSidebarNavTabs,
  isSidebarNavTabEnabled,
  TRJ_ANALYTICS_ENABLED,
} from "./lib/featureFlags.js";
import { buildTrjAnalyticsRows } from "./lib/trjAnalyticsRows.js";
import { buildMetrocountResultRows } from "./lib/metrocountResultRows.js";
import { APP_SHELL, APP_SHELL_STYLE, APP_VERSION } from "./lib/appShell.js";
import { fetchAdUser } from "./api/ad.js";
import { useAuthRefresh } from "./hooks/useAuthRefresh.js";
import { fetchAppInfo } from "./api/ops.js";
import { HOME_UPLOAD_TARGET, inferHomeProjectId } from "./lib/homeUploadRouter.js";
import UnifiedAnalyticsDashboard from "./components/UnifiedAnalyticsDashboard.jsx";
import { buildRawUploadProgress } from "./lib/rawUploadProgress.js";
import { rawUploadNetworkPanelActive } from "./lib/networkRetry.js";
import { readThemeIsDark, writeThemeIsDark } from "./lib/themePreference.js";

export default function App() {
  const [isDarkMode, setIsDarkModeState] = useState(readThemeIsDark);
  const setIsDarkMode = useCallback((updater) => {
    setIsDarkModeState((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      writeThemeIsDark(Boolean(next));
      return Boolean(next);
    });
  }, []);
  const [showHomeUpload, setShowHomeUpload] = useState(true);
  const [fromHomeUpload, setFromHomeUpload] = useState(false);
  const [showReturnHomeConfirm, setShowReturnHomeConfirm] = useState(false);
  const [pendingNavAfterCancel, setPendingNavAfterCancel] = useState(null);
  const [rawWorkspaceSnapshot, setRawWorkspaceSnapshot] = useState({
    showHomeUpload: true,
    fromHomeUpload: false,
    activeUploadTab: "bt",
  });
  const [analyticsWorkspaceMounted, setAnalyticsWorkspaceMounted] = useState(false);
  const [activeUploadTab, setActiveUploadTab] = useState("bt");
  const uploadShell = { isDarkMode, setIsDarkMode, activeUploadTab, setActiveUploadTab };
  const btUpload = useBtUpload(uploadShell);
  const trjUpload = useTrjUpload({
    d: btUpload.d,
    theme: btUpload.theme,
    inputCls: btUpload.inputCls,
    labelCls: btUpload.labelCls,
    isDarkMode: btUpload.isDarkMode,
    setIsDarkMode: btUpload.setIsDarkMode,
    activeUploadTab: btUpload.activeUploadTab,
    onSwitchUploadTab: btUpload.onSwitchUploadTab,
    selectedUploadType: btUpload.selectedUploadType,
  });
  const deliverableUpload = useDeliverableUpload({
    isDarkMode: btUpload.isDarkMode,
    setIsDarkMode: btUpload.setIsDarkMode,
    activeUploadTab: btUpload.activeUploadTab,
    onSwitchUploadTab: btUpload.onSwitchUploadTab,
    selectedUploadType: btUpload.selectedUploadType,
  });
  const u =
    btUpload.activeUploadTab === "trj"
      ? trjUpload
      : btUpload.activeUploadTab === "deliverable"
        ? deliverableUpload
        : btUpload;
  const isUnifiedAnalyticsTab =
    DATA_ANALYTICS_EXPLORER_ENABLED && u.activeUploadTab === "analytics";
  useEffect(() => {
    if (isUnifiedAnalyticsTab) setAnalyticsWorkspaceMounted(true);
  }, [isUnifiedAnalyticsTab]);
  // If a feature flag is turned off, leave any disabled workspace tab.
  useEffect(() => {
    if (DELIVERABLE_UPLOAD_ENABLED) return;
    if (btUpload.activeUploadTab !== "deliverable") return;
    setShowHomeUpload(true);
    btUpload.onSwitchUploadTab("bt");
  }, [btUpload.activeUploadTab, btUpload.onSwitchUploadTab]);
  // Keep the page chrome (body) in sync with theme so nav expand gaps never flash dark.
  useEffect(() => {
    const bg = u.d ? "#070d1a" : "#e2e9f2";
    document.documentElement.classList.toggle("app-dark", u.d);
    document.documentElement.classList.toggle("app-light", !u.d);
    document.documentElement.style.setProperty("--bg-base", bg);
    document.body.style.backgroundColor = bg;
    document.body.style.color = u.d ? "#c8dff8" : "#1e293b";
  }, [u.d]);
  // Deliverable + Analytics live in the left tools nav (feature-flagged).
  const { showReloadConfirm, confirmReload, cancelReload } = useReloadGuard(
    btUpload.hasActiveSession || trjUpload.hasActiveSession || deliverableUpload.hasActiveSession,
  );
  useAuthRefresh();
  const [adUser, setAdUser] = useState(null);
  const [mcResultTab, setMcResultTab] = useState("results");
  const [trjResultTab, setTrjResultTab] = useState("results");
  const [showTrjProcessConfirm, setShowTrjProcessConfirm] = useState(false);
  const [showTrjCancelConfirm, setShowTrjCancelConfirm] = useState(false);
  const [appInfo, setAppInfo] = useState(null);

  const isTransferInProgress = Boolean(
    btUpload.loading || trjUpload.loading || deliverableUpload.loading || deliverableUpload.checkingDuplicates
  );

  const toolsNavActiveId = showHomeUpload
    ? "raw"
    : u.activeUploadTab === "deliverable" || u.activeUploadTab === "analytics"
      ? u.activeUploadTab
      : "raw";

  const isRawWorkspace =
    showHomeUpload ||
    (btUpload.activeUploadTab !== "deliverable" && btUpload.activeUploadTab !== "analytics");

  const rawUploadProgress = useMemo(() => {
    if (!isRawWorkspace) return null;
    return buildRawUploadProgress({
      showHomeUpload,
      uploadTab: btUpload.activeUploadTab,
      loading: Boolean(u.loading),
      hasResult: Boolean(u.result),
      postUploadMinimalUi: Boolean(u.postUploadMinimalUi),
      isTrjUpload: Boolean(u.isTrjUpload),
    });
  }, [
    isRawWorkspace,
    showHomeUpload,
    btUpload.activeUploadTab,
    u.loading,
    u.result,
    u.postUploadMinimalUi,
    u.isTrjUpload,
  ]);

  const navigateAfterClear = (target) => {
    if (target === "raw" || !target) {
      setFromHomeUpload(false);
      setShowHomeUpload(true);
      btUpload.onSwitchUploadTab("bt");
      return;
    }
    setShowHomeUpload(false);
    setFromHomeUpload(false);
    btUpload.onSwitchUploadTab(target);
  };

  const navigateRetain = (target) => {
    let nextSnapshot = rawWorkspaceSnapshot;
    if (isRawWorkspace && target !== "raw") {
      nextSnapshot = {
        showHomeUpload,
        fromHomeUpload,
        activeUploadTab: btUpload.activeUploadTab,
      };
      setRawWorkspaceSnapshot(nextSnapshot);
    }
    if (target === "raw") {
      setShowHomeUpload(nextSnapshot.showHomeUpload);
      setFromHomeUpload(nextSnapshot.fromHomeUpload);
      btUpload.onSwitchUploadTab(nextSnapshot.activeUploadTab);
      return;
    }
    setShowHomeUpload(false);
    btUpload.onSwitchUploadTab(target);
  };

  const performCancelAndNavigate = async (target = "raw") => {
    // Always hard-stop TRJ ingest (even if UI loading already flipped off).
    if (typeof trjUpload.onCancelUpload === "function") {
      try {
        await trjUpload.onCancelUpload();
      } catch {
        // clear below regardless
      }
    }
    btUpload.onClearSelection();
    trjUpload.onClearSelection();
    deliverableUpload.onClearSelection?.();
    setShowReturnHomeConfirm(false);
    setPendingNavAfterCancel(null);
    setRawWorkspaceSnapshot({
      showHomeUpload: true,
      fromHomeUpload: false,
      activeUploadTab: "bt",
    });
    setAnalyticsWorkspaceMounted(false);
    navigateAfterClear(target);
  };

  const requestReturnHome = () => {
    if (isTransferInProgress) {
      setPendingNavAfterCancel("raw");
      setShowReturnHomeConfirm(true);
      return;
    }
    void performCancelAndNavigate("raw");
  };

  const handleReturnHome = requestReturnHome;

  const handleReturnToTrjCloud = () => {
    if (isTransferInProgress) {
      setPendingNavAfterCancel("raw");
      setShowReturnHomeConfirm(true);
      return;
    }
    trjUpload.returnToTrjCloudUpload();
    btUpload.onSwitchUploadTab("trj");
    setFromHomeUpload(true);
    setShowHomeUpload(false);
    setTrjResultTab("results");
  };

  const handleToolsNavSelect = (id) => {
    if (!isSidebarNavTabEnabled(id)) return;
    if (id === toolsNavActiveId) return;
    if (isTransferInProgress) {
      setPendingNavAfterCancel(id);
      setShowReturnHomeConfirm(true);
      return;
    }
    if (SIDEBAR_NAV_RETAIN_PAGE_ENABLED) {
      navigateRetain(id);
      return;
    }
    if (id === "raw") {
      void performCancelAndNavigate("raw");
      return;
    }
    navigateAfterClear(id);
  };

  const showToolsNav = getEnabledSidebarNavTabs().length > 0;
  const handleHomeCloudSelect = () => {
    btUpload.onClearSelection();
    trjUpload.onClearSelection();
    deliverableUpload.onClearSelection?.();
    btUpload.onSwitchUploadTab("trj");
    setFromHomeUpload(true);
    setShowHomeUpload(false);
  };

  const handleHomeLocalRouted = async (routed) => {
    if (routed.target === HOME_UPLOAD_TARGET.TRJ) {
      btUpload.onSwitchUploadTab("trj");
      trjUpload.ingestLocalFromHome(routed.items, routed.rootName);
    } else {
      await btUpload.ingestFromHome({
        targetTab: routed.target,
        items: routed.items,
        pickMode: routed.pickMode,
        rootName: routed.rootName,
        files: routed.files,
        projectId: routed.target === HOME_UPLOAD_TARGET.BT ? inferHomeProjectId(routed.items) : "",
      });
    }
    setFromHomeUpload(true);
    setShowHomeUpload(false);
  };

  // Reset analytics tab whenever a new upload result arrives.
  useEffect(() => { setMcResultTab("results"); }, [u.result]);
  useEffect(() => { setTrjResultTab("results"); }, [u.result]);
  useEffect(() => {
    if (!TRJ_ANALYTICS_ENABLED && trjResultTab === "analytics") setTrjResultTab("results");
  }, [trjResultTab]);
  useEffect(() => {
    if (!u.isTrjUpload) setShowTrjProcessConfirm(false);
    if (!u.isTrjUpload || !u.loading) setShowTrjCancelConfirm(false);
  }, [u.isTrjUpload, u.loading]);

  async function loadAppData(aliveRef) {
    try {
      const userInfo = await fetchAdUser();
      const displayName =
        userInfo?.created_by || userInfo?.display_name || userInfo?.sam_account_name;
      if (aliveRef.current && displayName) setAdUser({ ...userInfo, created_by: displayName });
    } catch {
      if (aliveRef.current) setAdUser(null);
    }
    if (!aliveRef.current) return;
    try {
      const info = await fetchAppInfo();
      if (aliveRef.current) setAppInfo(info);
    } catch {
      if (aliveRef.current) setAppInfo({ database_configured: false, database_label: "Not configured" });
    }
  }

  // Load profile + ops info once AuthGate has a JWT.
  const onAuthSignedIn = useCallback(() => {
    const alive = { current: true };
    void loadAppData(alive);
  }, []);

  useEffect(() => {
    // If a token already exists from a prior tab session, hydrate chip ASAP
    // (AuthGate will also fire onSignedIn after validation).
    if (sessionStorage.getItem("bt_jwt")) {
      const alive = { current: true };
      void loadAppData(alive);
      return () => {
        alive.current = false;
      };
    }
    return undefined;
  }, []);
  const uploadPct =
    u.uploadProgress && u.uploadProgress.total > 0
      ? Math.max(0, Math.min(100, (100 * u.uploadProgress.done) / u.uploadProgress.total))
      : 0;
  const useSegmentedUploadProgress = u.isMetrocountUpload || u.isBtUpload || u.isDeliverableUpload;
  const uploadPhaseProgress = u.uploadProgress?.phases || {
    reading: 0,
    parsing: 0,
    writing: 0,
  };
  const footerVersion = `${APP_VERSION}.${appInfo?.database_ip_suffix || "0"}`;
  const uploadProgressLabel = u.uploadProgress?.activeLabel
    || (uploadPct < 8
      ? "Reading data..."
      : uploadPct < 97
        ? "Processing..."
        : "Finalizing results...");
  const showUploadProgressPanel =
    rawUploadNetworkPanelActive(u)
    || (
      u.loading
      && (u.isTrjUpload || Boolean(u.uploadProgress?.total > 0))
    );
  const uploadProgressPanel = showUploadProgressPanel ? (
    <McUploadProgressPanel
      u={u}
      uploadPct={uploadPct}
      uploadPhaseProgress={uploadPhaseProgress}
      uploadProgressLabel={uploadProgressLabel}
      useSegmentedUploadProgress={useSegmentedUploadProgress}
    />
  ) : null;

  const metrocountResultRows = buildMetrocountResultRows(u);
  const trjAnalyticsRows = useMemo(
    () => (
      u.isTrjUpload
        ? buildTrjAnalyticsRows(u.dbAnalyticsResult || u.dbValidationResult)
        : []
    ),
    [u.isTrjUpload, u.dbAnalyticsResult, u.dbValidationResult],
  );
  const showTrjAnalytics = TRJ_ANALYTICS_ENABLED && (
    trjAnalyticsRows.length > 0 || u.dbAnalyticsLoading || u.dbValidationLoading
  );

  return (
    <AuthGate onSignedIn={onAuthSignedIn} d={u.d} onToggleTheme={() => setIsDarkMode((v) => !v)}>
    <BtAppFileSidebarProvider d={u.d} bgClass={u.theme.bg}>
      <>
      {u.isBtUpload && u.showConfirmModal && u.confirmModalKind === "review" && (
        <BtUploadReviewModal
          diff={u.uploadReviewDiff}
          onConfirm={u.onConfirmUpload}
          onCancel={u.onCancelConfirm}
          d={u.d}
          theme={u.theme}
          appendMode={BT_GCS_APPEND_ON_REUPLOAD}
        />
      )}
      {u.isBtUpload && u.showConfirmModal && u.confirmModalKind === "ready" && (
        <ConfirmUploadModal
          fileCount={u.generatedPlan?.totalClassified ?? u.fileItems.length}
          onConfirm={() => u.onConfirmUpload()}
          onCancel={u.onCancelConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isMetrocountUpload && u.showMetrocountExistingModal && (
        <MetrocountExistingModal
          existingFiles={u.metrocountExistingFiles}
          onConfirm={u.onConfirmMetrocountExisting}
          onSkip={u.onSkipMetrocountExisting}
          onCancel={u.onCancelMetrocountExistingConfirm}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isTrjUpload && u.showTrjExistingModal && (
        <TrjExistingConfirmModal
          matches={u.trjExistingMatches}
          onConfirm={() => {
            const intent = u.onConfirmTrjExisting();
            if (intent === "process") void u.onUpload();
          }}
          onCancel={u.onCancelTrjExisting}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isTrjUpload && showTrjProcessConfirm && (
        <TrjProcessConfirmModal
          projectId={u.projectId.trim()}
          locationId={u.locationId.trim()}
          locationIds={u.locationIds}
          invalidFiles={u.trjInvalidFiles || []}
          validCount={u.trjDetection?.count || 0}
          onConfirm={async () => {
            setShowTrjProcessConfirm(false);
            const blocked = await u.warnIfTrjAlreadyInDb({ forProcess: true });
            if (!blocked) void u.onUpload();
          }}
          onCancel={() => setShowTrjProcessConfirm(false)}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isTrjUpload && showTrjCancelConfirm && (
        <TrjCancelConfirmModal
          onConfirm={() => {
            setShowTrjCancelConfirm(false);
            void u.onCancelUpload();
          }}
          onCancel={() => setShowTrjCancelConfirm(false)}
          d={u.d}
          theme={u.theme}
        />
      )}
      {u.isDeliverableUpload && u.showDuplicateConfirm && (
        <DeliverableDuplicateConfirmModal
          files={u.duplicateFiles}
          newFileCount={u.duplicateNewFileCount}
          onConfirm={u.onConfirmDuplicateUpload}
          onSkipDuplicates={u.onSkipDuplicateUpload}
          onCancel={u.onCancelDuplicateUpload}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showReturnHomeConfirm && (
        <ReturnHomeConfirmModal
          onConfirm={() => void performCancelAndNavigate(pendingNavAfterCancel || "raw")}
          onCancel={() => {
            setShowReturnHomeConfirm(false);
            setPendingNavAfterCancel(null);
          }}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showReloadConfirm && (
        <ReloadConfirmModal
          onConfirm={confirmReload}
          onCancel={cancelReload}
          d={u.d}
          theme={u.theme}
        />
      )}
      {showToolsNav ? (
        <AppToolsSideNav
          d={u.d}
          theme={u.theme}
          activeId={toolsNavActiveId}
          onSelect={handleToolsNavSelect}
          userName={adUser?.created_by || null}
          userTitle={adUser?.sam_account_name || adUser?.remote_user || undefined}
          onToggleTheme={() => u.setIsDarkMode((v) => !v)}
        />
      ) : null}

      <main className={`${APP_SHELL} flex-1 py-8 pb-16 space-y-5`} style={APP_SHELL_STYLE}>
      {isRawWorkspace && rawUploadProgress?.steps?.length ? (
        <div className="-mb-1 px-0.5">
          <RawUploadStepProgress
            progress={rawUploadProgress}
            onChooseFiles={handleReturnHome}
            d={u.d}
            theme={u.theme}
          />
        </div>
      ) : null}
      {SIDEBAR_NAV_RETAIN_PAGE_ENABLED &&
      DATA_ANALYTICS_EXPLORER_ENABLED &&
      (isUnifiedAnalyticsTab || analyticsWorkspaceMounted) ? (
        <section
          className={`relative overflow-visible rounded-2xl border p-6 pl-8 transition-all duration-200 ${u.theme.card} ${
            isUnifiedAnalyticsTab && !showHomeUpload ? "" : "hidden"
          }`}
          aria-hidden={!(isUnifiedAnalyticsTab && !showHomeUpload)}
        >
          <UnifiedAnalyticsDashboard
            d={u.d}
            theme={u.theme}
            active={isUnifiedAnalyticsTab && !showHomeUpload}
          />
        </section>
      ) : null}
      {showHomeUpload ? (
        <HomeUploadPage
          d={u.d}
          theme={u.theme}
          onCloudSelect={handleHomeCloudSelect}
          onLocalRouted={handleHomeLocalRouted}
        />
      ) : (
        <RawUploadWorkspace
          u={u}
          fromHomeUpload={fromHomeUpload}
          onReturnHome={handleReturnHome}
          onReturnToTrjCloud={handleReturnToTrjCloud}
          isUnifiedAnalyticsTab={isUnifiedAnalyticsTab}
          mcResultTab={mcResultTab}
          setMcResultTab={setMcResultTab}
          trjResultTab={trjResultTab}
          setTrjResultTab={setTrjResultTab}
          onRequestTrjProcess={() => {
            setShowTrjProcessConfirm(true);
          }}
          onRequestTrjCancel={() => setShowTrjCancelConfirm(true)}
          metrocountResultRows={metrocountResultRows}
          trjAnalyticsRows={trjAnalyticsRows}
          showTrjAnalytics={showTrjAnalytics}
          uploadProgressPanel={uploadProgressPanel}
        />
      )}
      </main>
      <footer
        className={`fixed bottom-0 right-0 z-20 h-14 border-t transition-[left] duration-200 ${u.theme.bg} ${
          u.d ? "border-[#1e3052]" : "border-[#c5d0de]"
        }`}
        style={{ left: "calc(var(--bt-tools-nav-w, 0px) + var(--bt-file-sidebar-w, 0px))" }}
      >
        <div className={`${APP_SHELL} flex h-full items-center`} style={APP_SHELL_STYLE}>
          <div
            className={`flex w-full flex-col gap-0.5 text-[11px] leading-tight sm:flex-row sm:items-center sm:justify-between ${
              u.d ? "text-slate-400" : "text-slate-500"
            }`}
          >
            <span>Version: {footerVersion}</span>
            <span>Created by: ORO</span>
          </div>
        </div>
      </footer>
      </>
    </BtAppFileSidebarProvider>
    </AuthGate>
  );
}
