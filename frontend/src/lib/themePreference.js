/** Persisted light/dark preference across login → landing (and later visits). */
const STORAGE_KEY = "bt-theme-dark";

/** Light unless the user has saved a dark preference. */
export function readThemeIsDark() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "0") return false;
    if (value === "1") return true;
  } catch {
    /* private mode / blocked storage */
  }
  return false;
}

export function writeThemeIsDark(isDark) {
  try {
    localStorage.setItem(STORAGE_KEY, isDark ? "1" : "0");
  } catch {
    /* ignore */
  }
}
