/**
 * Turn raw upload errors into a short user message + optional technical line for support.
 * @param {string} rawMessage
 * @param {unknown} [err] — axios error or Error from fetch
 * @returns {{ summary: string; technical: string }}
 */
export function friendlyUploadFailure(rawMessage, err) {
  const raw = String(rawMessage || "");
  const msg = raw.toLowerCase();
  const status = err?.response?.status;
  const code = err?.code;

  if (status === 502 || status === 503 || status === 504 || msg.includes("status code 502")) {
    return {
      summary: "The upload service was temporarily unavailable. Try again in a moment.",
      technical: raw,
    };
  }

  if (status === 429 || msg.includes("429")) {
    return {
      summary: "Too many requests right now. Wait a bit, then try again.",
      technical: raw,
    };
  }

  if (
    code === "ECONNABORTED" ||
    msg.includes("network error") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed")
  ) {
    return {
      summary: "Your network connection dropped or is unstable.",
      technical: raw,
    };
  }

  if (msg.includes("timeout")) {
    return {
      summary: "The request took too long and timed out.",
      technical: raw,
    };
  }

  if (msg.includes("http 404") || msg.includes('"code":404')) {
    return {
      summary: "This upload could not be continued (session expired or was interrupted).",
      technical: raw,
    };
  }

  if (msg.includes("too many retries")) {
    return {
      summary: "Cloud storage was busy or kept failing. Try again later.",
      technical: raw,
    };
  }

  if (msg.includes("aborted")) {
    return {
      summary: "Upload was cancelled.",
      technical: raw,
    };
  }

  return {
    summary: "This file could not be uploaded.",
    technical: raw,
  };
}

/**
 * Top-of-page API errors (limits, etc.) — short line for users.
 * @param {unknown} err
 * @param {string} requestId
 */
export function friendlyTopLevelApiError(err, requestId) {
  const status = err?.response?.status;
  const detail = err?.response?.data?.detail;
  const code = typeof detail === "object" && detail && !Array.isArray(detail) ? detail.error : null;
  const message = typeof detail === "object" && detail && !Array.isArray(detail) ? detail.message : null;

  if (status === 502 || status === 503) {
    return {
      summary: "The server could not reach storage. Try again shortly.",
      technical: `${message || err?.message || ""} (request id: ${requestId})`.trim(),
    };
  }

  if (status === 400 && code === "FILE_TOO_LARGE") {
    return { summary: message || "A file is larger than the allowed limit.", technical: `request id: ${requestId}` };
  }

  if (status === 400 && message) {
    return { summary: message, technical: `request id: ${requestId}` };
  }

  const fallback = message || err?.message || "Something went wrong.";
  return {
    summary: typeof fallback === "string" ? fallback : "Something went wrong.",
    technical: `request id: ${requestId}`,
  };
}
