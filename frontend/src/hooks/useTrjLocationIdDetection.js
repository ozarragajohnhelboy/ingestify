import { useEffect, useState } from "react";
import {
  cloudTrjFolderPaths,
  locationIdsFromFolderPaths,
  localTrjFolderPaths,
  sameLocationIds,
} from "../lib/trjLocationIds.js";

const EMPTY_DETECTION = { key: "", ids: [] };
const LOCAL_KEY = "local";

function cloudKey(prefixes, folderCounts) {
  const folders = (Array.isArray(folderCounts) ? folderCounts : []).map((entry) => entry?.folder);
  return `cloud:${prefixes.join(";")}|${folders.join(";")}`;
}

/**
 * Location / custom IDs read from the picked TRJ folder names. They fill the
 * location fields once per pick; the user can edit them afterwards.
 */
export function useTrjLocationIdDetection({
  locationIds,
  setLocationId,
  setAdditionalLocationIds,
  trjLocalMode,
  trjSourcePrefixes,
  trjDetection,
}) {
  const [detection, setDetection] = useState(EMPTY_DETECTION);

  const applyDetected = (key, ids) => {
    setDetection({ key, ids });
    setLocationId(ids[0] || "");
    setAdditionalLocationIds(ids.slice(1));
  };

  const detectLocalLocationIds = (items, rootName) => {
    applyDetected(LOCAL_KEY, locationIdsFromFolderPaths(localTrjFolderPaths(items, rootName)));
  };

  const currentKey = trjLocalMode ? LOCAL_KEY : cloudKey(trjSourcePrefixes, trjDetection.folderCounts);
  const ready = trjDetection.status === "ready";

  useEffect(() => {
    if (trjLocalMode) return;
    if (!trjSourcePrefixes.length) {
      setDetection((previous) => (previous.key ? EMPTY_DETECTION : previous));
      return;
    }
    if (!ready || detection.key === currentKey) return;
    applyDetected(
      currentKey,
      locationIdsFromFolderPaths(cloudTrjFolderPaths(trjSourcePrefixes, trjDetection.folderCounts)),
    );
  }, [trjLocalMode, trjSourcePrefixes, ready, currentKey, detection.key]);

  const current = detection.key === currentKey ? detection : null;
  return {
    detectLocalLocationIds,
    detectedLocationIds: current ? current.ids : [],
    locationIdsNotFound: Boolean(current) && current.ids.length === 0,
    // Without folder-read IDs, the IDs are the user's own.
    locationIdsEdited: !current || !sameLocationIds(locationIds, current.ids),
  };
}
