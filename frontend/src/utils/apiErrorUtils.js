export function extractApiError(err, fallbackMessage = "Request failed") {
  if (err?.code === "UNAUTHORIZED" && !err.response) {
    return { status: 401, code: "UNAUTHORIZED", message: err.message };
  }
  const status = err?.response?.status || err?.status || 500;
  const data = err?.response?.data || {};
  const code = data.code || (status === 401 ? "UNAUTHORIZED" : "API_ERROR");
  const message =
    data.message || data.msg || err?.message || fallbackMessage;
  return { status, code, message };
}

export function createClientIdempotencyKey(prefix = "req") {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
