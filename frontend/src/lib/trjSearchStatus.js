export function trjSearchStatusMessage({ loading, started, stopped, resultCount }) {
  if (loading) return resultCount > 0 ? "Searching for more matches..." : "Searching...";
  if (stopped) return null;
  if (!started) return "Searching...";
  if (resultCount > 0) return `${resultCount} matches found.`;
  return "No matching TRJ files or folders found.";
}
