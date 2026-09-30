import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { BtFlowCompareStandalonePage } from "./components/BtFlowCompareStandalonePage.jsx";
import {
  applyBtFlowCompareAuth,
  consumeBtFlowCompareStandaloneData,
  readBtFlowCompareStandaloneToken,
} from "./lib/btFlowCompareLaunch.js";
import "./index.css";
import { readThemeIsDark } from "./lib/themePreference.js";

const bootstrapTheme = readThemeIsDark();
document.documentElement.classList.toggle("app-dark", bootstrapTheme);
document.documentElement.classList.toggle("app-light", !bootstrapTheme);
if (!bootstrapTheme) {
  document.body.style.backgroundColor = "#e2e9f2";
  document.body.style.color = "#1e293b";
}

const flowCompareToken = readBtFlowCompareStandaloneToken();
const flowCompareData = flowCompareToken ? consumeBtFlowCompareStandaloneData(flowCompareToken) : null;

// New tab opens with noopener → empty sessionStorage. Restore JWT before any /api call
// (project-locations, geocode-driven auto-view) so the map can leave Wellington.
if (flowCompareData?.authToken) {
  applyBtFlowCompareAuth(flowCompareData.authToken);
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {flowCompareToken ? (
      <BtFlowCompareStandalonePage
        projectId={flowCompareData?.projectId || ""}
        files={flowCompareData?.files || []}
        loadAllLocations={Boolean(flowCompareData?.loadAllLocations)}
      />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
