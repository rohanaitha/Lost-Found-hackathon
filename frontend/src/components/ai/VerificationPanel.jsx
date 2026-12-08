import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  createClientIdempotencyKey,
  extractApiError,
  fetchVerificationSession,
  startVerification,
  submitVerificationAnswer,
} from "../../api/aiApi";
import StatusBadge from "./StatusBadge";

function getSessionStorageKey(matchId) {
  return `lf_verify_session_${matchId}`;
}

export default function VerificationPanel({
  matchId,
  matchRole,
  onVerificationUpdated,
}) {
  const [session, setSession] = useState(null);
  const [answers, setAnswers] = useState({});
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState("");
  const [remainingText, setRemainingText] = useState("");

  // Resume stored session if available for this match
  useEffect(() => {
    if (!matchId) return;
    const savedSessionId = sessionStorage.getItem(getSessionStorageKey(matchId));
    if (!savedSessionId) return;

    let active = true;
    setLoading(true);
    fetchVerificationSession(savedSessionId)
      .then((data) => {
        if (!active) return;
        setSession(data);
        onVerificationUpdated?.(data);
      })
      .catch(() => {
        // Ignore stale or inaccessible cached session ID
        sessionStorage.removeItem(getSessionStorageKey(matchId));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [matchId, onVerificationUpdated]);

  // Live countdown timer for pending verification session
  useEffect(() => {
    if (!session?.expiresAt || session?.status !== "pending") {
      setRemainingText("");
      return;
    }

    const updateTimer = () => {
      const diffMs = new Date(session.expiresAt).getTime() - Date.now();
      if (diffMs <= 0) {
        setRemainingText("Expired");
        return;
      }
      const mins = Math.floor(diffMs / 60000);
      const secs = Math.floor((diffMs % 60000) / 1000);
      setRemainingText(`${mins}m ${secs.toString().padStart(2, "0")}s`);
    };

    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [session]);

  const handleStart = async () => {
    if (loading || submitting) return;
    setLoading(true);
    setError(null);
    setSuccessMsg("");

    try {
      const data = await startVerification(matchId);
      setSession(data);
      setAnswers({});
      if (data?.sessionId) {
        sessionStorage.setItem(getSessionStorageKey(matchId), data.sessionId);
      }
      onVerificationUpdated?.(data);
    } catch (err) {
      setError(extractApiError(err, "Failed to start ownership verification."));
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!session?.sessionId || loading) return;
    setLoading(true);
    setError(null);
    try {
      const updated = await fetchVerificationSession(session.sessionId);
      setSession(updated);
      onVerificationUpdated?.(updated);
    } catch (err) {
      setError(extractApiError(err, "Failed to refresh verification status."));
    } finally {
      setLoading(false);
    }
  };

  const handleAnswerChange = (questionId, value) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  };

  const handleSubmitAnswers = async (e) => {
    e.preventDefault();
    if (!session?.sessionId || submitting) return;

    const questions = session.questions || [];
    for (const q of questions) {
      if (!String(answers[q.id] || "").trim()) {
        setError({
          code: "INVALID_ANSWERS",
          message: "Please answer all verification questions before submitting.",
        });
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    setSuccessMsg("");

    try {
      const payloadAnswers = questions.map((q) => ({
        questionId: q.id,
        answer: String(answers[q.id] || "").trim(),
      }));
      const updated = await submitVerificationAnswer(session.sessionId, {
        answers: payloadAnswers,
        submissionId: createClientIdempotencyKey("ans"),
      });

      setSession(updated);
      onVerificationUpdated?.(updated);

      if (updated.status === "passed") {
        setSuccessMsg(
          "Ownership verification passed. You can now initiate handover recovery below."
        );
      } else if (updated.status === "manual_review") {
        setSuccessMsg(
          "Your answers were routed for manual review by an authorized reviewer."
        );
      } else if (updated.status === "pending") {
        setError({
          code: "INCORRECT_ATTEMPT",
          message: `Verification answers did not match closely enough. ${updated.attemptsRemaining} attempt(s) remaining.`,
        });
      }
    } catch (err) {
      const parsed = extractApiError(err, "Failed to submit answers.");
      setError(parsed);
      if (parsed.code === "SESSION_EXPIRED") {
        handleRefresh();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isClaimant = matchRole === "claimant";

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-violet-400" />
          <h2 className="text-lg font-bold text-white">
            Ownership Verification
          </h2>
        </div>
        {session?.status && <StatusBadge status={session.status} />}
      </div>

      {!isClaimant && !session && (
        <div className="rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-gray-300 flex items-start gap-3">
          <Lock className="w-5 h-5 text-violet-300 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-white">
              Claimant verification required
            </p>
            <p className="text-gray-400 mt-1">
              As the found-item reporter, you cannot verify ownership on behalf
              of the claimant. Once the claimant passes verification, you will be
              notified to coordinate handover recovery.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <div>
            <span className="font-semibold">{error.code}: </span>
            <span>{error.message}</span>
          </div>
        </div>
      )}

      {successMsg && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-sm text-emerald-200 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
          <span>{successMsg}</span>
        </div>
      )}

      {isClaimant && !session && (
        <div className="space-y-4">
          <p className="text-sm text-gray-300">
            To protect item owners, AI generates private item-specific questions
            based on the found item&apos;s evidence. Passing verification unlocks
            mutual handover recovery.
          </p>
          <button
            onClick={handleStart}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full bg-violet-600 hover:bg-violet-500 disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-white transition"
          >
            <ShieldCheck className="w-4 h-4" />
            {loading ? "Starting Verification..." : "Start Ownership Verification"}
          </button>
        </div>
      )}

      {session && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-black/30 px-4 py-3 text-xs text-gray-300 border border-white/10">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Attempts remaining:{" "}
                <strong className="text-white">
                  {session.attemptsRemaining} / {session.maxAttempts}
                </strong>
              </span>
              {remainingText && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-amber-300" />
                  Expires in <strong className="text-white">{remainingText}</strong>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1 text-violet-300 hover:text-violet-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          {session.status === "pending" && isClaimant && (
            <form onSubmit={handleSubmitAnswers} className="space-y-4">
              {(session.questions || []).map((q, idx) => (
                <div
                  key={q.id}
                  className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`verify-${q.id}`}
                      className="text-sm font-semibold text-white"
                    >
                      {idx + 1}. {q.prompt}
                    </label>
                    <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-gray-300">
                      {q.category}
                    </span>
                  </div>
                  <input
                    id={`verify-${q.id}`}
                    type="text"
                    maxLength={500}
                    value={answers[q.id] || ""}
                    onChange={(e) => handleAnswerChange(q.id, e.target.value)}
                    placeholder="Enter your answer..."
                    disabled={submitting}
                    className="w-full rounded-lg border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white placeholder-gray-500 focus:border-violet-400 focus:outline-none"
                  />
                </div>
              ))}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-full bg-violet-600 hover:bg-violet-500 disabled:opacity-50 px-6 py-2.5 text-sm font-semibold text-white transition"
              >
                {submitting ? "Validating Answers..." : "Submit Verification Answers"}
              </button>
            </form>
          )}

          {session.status === "passed" && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
              Verification passed. Ownership handover is not yet confirmed — use
              the Recovery &amp; Handover section below to complete mutual
              confirmation.
            </div>
          )}

          {session.status === "manual_review" && (
            <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 p-4 text-sm text-orange-100">
              This verification session is in <strong>manual review</strong>.
              Recovery cannot start until an authorized reviewer records a
              decision.
            </div>
          )}

          {session.status === "failed" && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-100 flex items-start gap-2.5">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <div>
                Verification failed after exhausting all attempts. Recovery
                cannot proceed for this session.
              </div>
            </div>
          )}

          {session.status === "expired" && isClaimant && (
            <div className="rounded-xl border border-white/15 bg-black/30 p-4 text-sm text-gray-300 flex flex-wrap items-center justify-between gap-3">
              <span>This verification session has expired.</span>
              <button
                type="button"
                onClick={handleStart}
                disabled={loading}
                className="rounded-full bg-violet-600 hover:bg-violet-500 px-4 py-2 text-xs font-semibold text-white transition"
              >
                Start New Session
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
