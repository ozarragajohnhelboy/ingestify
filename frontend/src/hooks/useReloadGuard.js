import { useCallback, useEffect, useRef, useState } from "react";

function isReloadShortcut(event) {
  if (event.key === "F5") return true;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r") {
    return true;
  }
  return false;
}

/**
 * Warn before reload/leave when `active` is true.
 * F5 / Ctrl+R show a custom in-app modal; tab close still uses the browser's native prompt.
 */
export function useReloadGuard(active) {
  const [showReloadConfirm, setShowReloadConfirm] = useState(false);
  const allowUnloadRef = useRef(false);

  useEffect(() => {
    if (!active) {
      setShowReloadConfirm(false);
      return undefined;
    }

    const onKeyDown = (event) => {
      if (allowUnloadRef.current || !isReloadShortcut(event)) return;
      event.preventDefault();
      setShowReloadConfirm(true);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  useEffect(() => {
    if (!active) return undefined;

    const onBeforeUnload = (event) => {
      if (allowUnloadRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active]);

  const confirmReload = useCallback(() => {
    allowUnloadRef.current = true;
    setShowReloadConfirm(false);
    window.location.reload();
  }, []);

  const cancelReload = useCallback(() => {
    setShowReloadConfirm(false);
  }, []);

  return { showReloadConfirm, confirmReload, cancelReload };
}
