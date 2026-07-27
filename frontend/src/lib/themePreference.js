/** Persisted light/dark preference across login → landing (and later visits). */
const STORAGE_KEY = "bt-theme-dark";

/** Default dark when nothing is stored (seamless / first visit). */
export function readThemeIsDark() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "0") return false;
    if (value === "1") return true;
  } catch {
    /* private mode / blocked storage */
  }
  return true;
}

export function writeThemeIsDark(isDark) {
  try {
    localStorage.setItem(STORAGE_KEY, isDark ? "1" : "0");
  } catch {
    /* ignore */
  }
}
