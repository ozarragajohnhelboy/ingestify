import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { AllFlowEditTabPage } from "./components/AllFlowEditTabPage.jsx";
import { BtFlowCompareStandalonePage } from "./components/BtFlowCompareStandalonePage.jsx";
import {
  applyBtFlowCompareAuth,
  consumeBtFlowCompareStandaloneData,
  readBtFlowCompareStandaloneToken,
} from "./lib/btFlowCompareLaunch.js";
import { readAllFlowEditTabToken } from "./lib/allFlowEditTab.js";
import { readAllFlowViewMode } from "./lib/allFlowViewTab.js";
import "./index.css";
import { startIngestifyTabResponder } from "./lib/ingestifyTabs.js";
import { readThemeIsDark } from "./lib/themePreference.js";

const bootstrapTheme = readThemeIsDark();
document.documentElement.classList.toggle("app-dark", bootstrapTheme);
document.documentElement.classList.toggle("app-light", !bootstrapTheme);
document.body.style.backgroundColor = bootstrapTheme ? "#070d1a" : "#e2e9f2";
document.body.style.color = bootstrapTheme ? "#c8dff8" : "#1e293b";

const editTabToken = readAllFlowEditTabToken();
const flowCompareToken = editTabToken ? null : readBtFlowCompareStandaloneToken();
const flowCompareData = flowCompareToken ? consumeBtFlowCompareStandaloneData(flowCompareToken) : null;
const allFlowViewMode = flowCompareToken ? readAllFlowViewMode() : "";

// New tab opens with noopener → empty sessionStorage. Restore JWT before any /api call
// (project-locations, geocode-driven auto-view) so the map can leave Wellington.
if (flowCompareData?.authToken) {
  applyBtFlowCompareAuth(flowCompareData.authToken);
}

// The Ingestify tab answers when an All Flow tab asks if it is still open.
if (!flowCompareToken && !editTabToken) startIngestifyTabResponder();

function bootTree() {
  if (editTabToken) return <AllFlowEditTabPage token={editTabToken} />;
  if (flowCompareToken) {
    return (
      <BtFlowCompareStandalonePage
        projectId={flowCompareData?.projectId || ""}
        files={flowCompareData?.files || []}
        loadAllLocations={Boolean(flowCompareData?.loadAllLocations)}
        atrStudy={Boolean(flowCompareData?.atrStudy)}
        initialViewMode={allFlowViewMode}
      />
    );
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {bootTree()}
  </React.StrictMode>
);
