import axios from "axios";
import BACKEND_URL from "../config";
import {
  createClientIdempotencyKey,
  extractApiError,
} from "../utils/apiErrorUtils";

export { createClientIdempotencyKey, extractApiError };

function getAuthHeaders() {
  const token = localStorage.getItem("jwt_token");
  if (!token) {
    const err = new Error("Please log in to continue.");
    err.status = 401;
    err.code = "UNAUTHORIZED";
    throw err;
  }
  return {
    Authorization: `Bearer ${token}`,
  };
}

// ---------------------------------------------------------------------------
// Reports & AI Vision Analysis
// ---------------------------------------------------------------------------

export async function fetchMyPosts() {
  const res = await axios.get(`${BACKEND_URL}/myPosts`, {
    headers: getAuthHeaders(),
  });
  return Array.isArray(res.data) ? res.data : [];
}

export async function analyzeReport(category, id, { force = false } = {}) {
  const res = await axios.post(
    `${BACKEND_URL}/ai/analyze/${encodeURIComponent(category)}/${encodeURIComponent(
      id
    )}${force ? "?force=true" : ""}`,
    { force },
    { headers: getAuthHeaders() }
  );
  return res.data;
}

export async function fetchReportAnalysis(category, id) {
  const res = await axios.get(
    `${BACKEND_URL}/ai/analysis/${encodeURIComponent(
      category
    )}/${encodeURIComponent(id)}`,
    { headers: getAuthHeaders() }
  );
  return res.data;
}

// ---------------------------------------------------------------------------
// AI Matching
// ---------------------------------------------------------------------------

export async function fetchMyMatches({ role, category, status } = {}) {
  const params = new URLSearchParams();
  if (role) params.set("role", role);
  if (category) params.set("category", category);
  if (status) params.set("status", status);
  const qs = params.toString();
  const res = await axios.get(
    `${BACKEND_URL}/ai/matches${qs ? `?${qs}` : ""}`,
    { headers: getAuthHeaders() }
  );
  return res.data?.matches || [];
}

export async function fetchMatchById(matchId) {
  const res = await axios.get(
    `${BACKEND_URL}/ai/matches/${encodeURIComponent(matchId)}`,
    { headers: getAuthHeaders() }
  );
  return res.data;
}

export async function recomputeReportMatches(category, id) {
  const res = await axios.post(
    `${BACKEND_URL}/ai/matches/recompute/${encodeURIComponent(
      category
    )}/${encodeURIComponent(id)}`,
    {},
    { headers: getAuthHeaders() }
  );
  return res.data;
}

// ---------------------------------------------------------------------------
// Ownership Verification (Phase 3)
// ---------------------------------------------------------------------------

export async function startVerification(matchId) {
  const res = await axios.post(
    `${BACKEND_URL}/ai/verification/${encodeURIComponent(matchId)}/start`,
    {},
    { headers: getAuthHeaders() }
  );
  return res.data;
}

export async function submitVerificationAnswer(
  sessionId,
  { answers, submissionId }
) {
  const key = submissionId || createClientIdempotencyKey("verify");
  const res = await axios.post(
    `${BACKEND_URL}/ai/verification/${encodeURIComponent(sessionId)}/answer`,
    { answers, submissionId: key },
    {
      headers: {
        ...getAuthHeaders(),
        "x-idempotency-key": key,
      },
    }
  );
  return res.data;
}

export async function fetchVerificationSession(sessionId) {
  const res = await axios.get(
    `${BACKEND_URL}/ai/verification/${encodeURIComponent(sessionId)}`,
    { headers: getAuthHeaders() }
  );
  return res.data;
}

// ---------------------------------------------------------------------------
// Recovery & Handover (Phase 4)
// ---------------------------------------------------------------------------

export async function startRecovery(matchId) {
  const res = await axios.post(
    `${BACKEND_URL}/ai/recovery/${encodeURIComponent(matchId)}/start`,
    {},
    { headers: getAuthHeaders() }
  );
  return res.data;
}

export async function confirmOrCancelRecovery(
  recoveryId,
  { action = "confirm", note = "", reason = "", confirmationId } = {}
) {
  const key = confirmationId || createClientIdempotencyKey("rec");
  const res = await axios.post(
    `${BACKEND_URL}/ai/recovery/${encodeURIComponent(recoveryId)}/confirm`,
    {
      action,
      ...(note ? { note } : {}),
      ...(reason ? { reason } : {}),
      confirmationId: key,
    },
    {
      headers: {
        ...getAuthHeaders(),
        "x-idempotency-key": key,
      },
    }
  );
  return res.data;
}

export async function fetchRecoveryById(recoveryId) {
  const res = await axios.get(
    `${BACKEND_URL}/ai/recovery/${encodeURIComponent(recoveryId)}`,
    { headers: getAuthHeaders() }
  );
  return res.data;
}

export async function fetchMyRecoveries({ status } = {}) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await axios.get(`${BACKEND_URL}/ai/recovery${qs}`, {
    headers: getAuthHeaders(),
  });
  return res.data?.recoveries || [];
}
