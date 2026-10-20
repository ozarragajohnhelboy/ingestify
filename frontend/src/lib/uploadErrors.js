/**
 * Turn raw upload errors into a short user message + optional technical line for support.
 * @param {string} rawMessage
 * @param {unknown} [err] — axios error or Error from fetch
 * @returns {{ summary: string; technical: string }}
 */
function extractApiErrorDetail(err) {
  const detail = err?.response?.data?.detail;

  if (!detail) return null;

  if (typeof detail === "string") {
    return { message: detail, technical: detail };
  }

  if (Array.isArray(detail)) {
    const lines = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const field = Array.isArray(item.loc) ? item.loc.slice(-1)[0] : "field";
          return item.msg ? `${field}: ${item.msg}` : JSON.stringify(item);
        }
        return String(item);
      })
      .filter(Boolean);
    return {
      message: lines[0] || null,
      technical: lines.join("\n"),
    };
  }

  if (typeof detail === "object") {
    const message = typeof detail.message === "string" ? detail.message : null;
    const errors = Array.isArray(detail.errors) ? detail.errors.map((item) => String(item)).filter(Boolean) : [];
    return {
      message: message || errors[0] || null,
      technical: [message, ...errors].filter(Boolean).join("\n"),
    };
  }

  return null;
}

export function friendlyUploadFailure(rawMessage, err) {
  const raw = String(rawMessage || "");
  const msg = raw.toLowerCase();
  const status = err?.response?.status;
  const code = err?.code;
  const apiDetail = extractApiErrorDetail(err);

  if (status === 502 || status === 503 || status === 504 || msg.includes("status code 502")) {
    return {
      summary: "The upload service was temporarily unavailable. Try again in a moment.",
      technical: raw,
    };
  }

  if (status === 429 || msg.includes("429")) {
    return {
      summary: apiDetail?.message || "Too many requests right now. Wait a bit, then try again.",
      technical: apiDetail?.technical || raw,
    };
  }

  if (
    code === "NETWORK_RETRY_TIMEOUT" ||
    msg.includes("unavailable for 5 minutes") ||
    msg.includes("unavailable for 60 seconds") ||
    msg.includes("network connection unavailable for")
  ) {
    return {
      summary: "No network connection during the reconnect wait. Use Retry when your connection is back.",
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

  if (status === 400 && apiDetail) {
    return {
      summary: apiDetail.message || "Upload validation failed.",
      technical: apiDetail.technical || raw,
    };
  }

  if (status === 422) {
    return {
      summary: apiDetail?.message || "The server could not process this upload request.",
      technical: apiDetail?.technical || raw,
    };
  }

  const summary =
    typeof apiDetail?.message === "string"
      ? apiDetail.message
      : "This file could not be uploaded.";
  return {
    summary,
    technical: apiDetail?.technical || raw,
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
  const message =
    typeof detail === "string"
      ? detail
      : typeof detail === "object" && detail && !Array.isArray(detail)
        ? detail.message
        : null;

  if (status === 502 || status === 503) {
    return {
      summary: message || "The server could not reach storage or the database. Try again shortly.",
      technical: `${message || err?.message || ""} (request id: ${requestId})`.trim(),
    };
  }

  if (status === 400 && code === "FILE_TOO_LARGE") {
    return { summary: message || "A file is larger than the allowed limit.", technical: `request id: ${requestId}` };
  }

  if (status === 400 && message) {
    return { summary: message, technical: `request id: ${requestId}` };
  }

  if (status === 422) {
    if (Array.isArray(detail)) {
      const first = detail[0];
      const field = Array.isArray(first?.loc) ? first.loc.slice(-1)[0] : "request";
      const msg = first?.msg || "Request validation failed.";
      return {
        summary: `Invalid ${field}: ${msg}`,
        technical: `request id: ${requestId}`,
      };
    }
    return {
      summary: message || "The server could not process this request (validation error).",
      technical: `request id: ${requestId}`,
    };
  }

  const fallback = message || err?.message || "Something went wrong.";
  return {
    summary: typeof fallback === "string" ? fallback : "Something went wrong.",
    technical: `request id: ${requestId}`,
  };
}

/**
 * Whether a failed upload row can be retried (job wait timeout or network drop).
 * @param {{ summary?: string; technical?: string; error?: string }} item
 */
export function isRetryableUploadTimeoutError(item) {
  const technical = String(item?.technical || item?.error || "").toLowerCase();
  const summary = String(item?.summary || "").toLowerCase();
  if (technical.includes("timed out waiting for job")) return true;
  if (summary.includes("took too long and timed out")) return true;
  if (summary.includes("network connection dropped") || summary.includes("network issue")) return true;
  if (technical.includes("sse disconnected") || technical.includes("network error")) return true;
  return false;
}
