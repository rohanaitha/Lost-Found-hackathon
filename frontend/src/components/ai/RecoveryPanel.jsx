import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Handshake,
  RefreshCw,
  XCircle,
} from "lucide-react";
import {
  confirmOrCancelRecovery,
  createClientIdempotencyKey,
  extractApiError,
  fetchRecoveryById,
  startRecovery,
} from "../../api/aiApi";
import StatusBadge from "./StatusBadge";

export default function RecoveryPanel({
  matchId,
  verificationStatus,
  initialRecovery = null,
  onRecoveryUpdated,
}) {
  const [recovery, setRecovery] = useState(initialRecovery);
  const [note, setNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [showCancelBox, setShowCancelBox] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    setRecovery(initialRecovery);
  }, [initialRecovery]);

  // If no initialRecovery passed but matchId exists, probe rec_${matchId} once
  useEffect(() => {
    if (!matchId || initialRecovery) return;
    let active = true;
    fetchRecoveryById(`rec_${matchId}`)
      .then((data) => {
        if (active && data) {
          setRecovery(data);
          onRecoveryUpdated?.(data);
        }
      })
      .catch(() => {
        // 404 is expected when recovery has not started yet
      });
    return () => {
      active = false;
    };
  }, [matchId, initialRecovery, onRecoveryUpdated]);

  const handleStartRecovery = async () => {
    if (loading || submitting) return;
    setLoading(true);
    setError(null);
    setSuccessMsg("");

    try {
      const data = await startRecovery(matchId);
      setRecovery(data);
      onRecoveryUpdated?.(data);
      setSuccessMsg(
        "Recovery handover started. Both parties must confirm handover completion."
      );
    } catch (err) {
      setError(extractApiError(err, "Unable to initiate recovery."));
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!recovery?.recoveryId || loading) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchRecoveryById(recovery.recoveryId);
      setRecovery(data);
      onRecoveryUpdated?.(data);
    } catch (err) {
      setError(extractApiError(err, "Failed to refresh recovery record."));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!recovery?.recoveryId || submitting) return;
    setSubmitting(true);
    setError(null);
    setSuccessMsg("");

    try {
      const updated = await confirmOrCancelRecovery(recovery.recoveryId, {
        action: "confirm",
        note: note.trim(),
        confirmationId: createClientIdempotencyKey("conf"),
      });
      setRecovery(updated);
      setNote("");
      onRecoveryUpdated?.(updated);

      if (updated.status === "completed") {
        setSuccessMsg(
          "Both parties confirmed. Recovery is now officially completed!"
        );
      } else {
        setSuccessMsg(
          "Your confirmation is recorded. Waiting for the other party to confirm."
        );
      }
    } catch (err) {
      setError(extractApiError(err, "Failed to confirm recovery."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!recovery?.recoveryId || submitting) return;
    setSubmitting(true);
    setError(null);
    setSuccessMsg("");

    try {
      const updated = await confirmOrCancelRecovery(recovery.recoveryId, {
        action: "cancel",
        reason: cancelReason.trim(),
        confirmationId: createClientIdempotencyKey("cancel"),
      });
      setRecovery(updated);
      setShowCancelBox(false);
      setCancelReason("");
      onRecoveryUpdated?.(updated);
      setSuccessMsg("Recovery handover has been cancelled.");
    } catch (err) {
      setError(extractApiError(err, "Failed to cancel recovery."));
    } finally {
      setSubmitting(false);
    }
  };

  const canStart =
    !recovery && String(verificationStatus || "").toLowerCase() === "passed";

  const isTerminal =
    recovery?.status === "completed" || recovery?.status === "cancelled";

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <Handshake className="w-5 h-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-white">
            Recovery &amp; Mutual Handover
          </h2>
        </div>
        {recovery?.status && <StatusBadge status={recovery.status} />}
      </div>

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

      {!recovery && (
        <div className="space-y-4">
          <p className="text-sm text-gray-300">
            {verificationStatus === "manual_review"
              ? "Recovery is blocked because verification is currently in manual review."
              : verificationStatus === "passed"
              ? "Verification passed! Either participant can initiate the mutual handover timeline."
              : "Recovery can only start after ownership verification reaches 'passed' status."}
          </p>
          <button
            type="button"
            onClick={handleStartRecovery}
            disabled={!canStart || loading}
            className="inline-flex items-center gap-2 rounded-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-5 py-2.5 text-sm font-semibold text-white transition"
          >
            <Handshake className="w-4 h-4" />
            {loading ? "Starting Recovery..." : "Start Recovery Handover"}
          </button>
        </div>
      )}

      {recovery && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
            <span>
              Your role:{" "}
              <strong className="text-white uppercase">{recovery.role}</strong>
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Status
            </button>
          </div>

          {/* Both parties' confirmation cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div
              className={`rounded-xl border p-4 ${
                recovery.ownerConfirmed
                  ? "border-emerald-400/30 bg-emerald-500/10"
                  : "border-white/10 bg-black/30"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">
                  Found-Item Owner (Handover)
                </span>
                {recovery.ownerConfirmed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <span className="text-xs text-amber-300">Pending</span>
                )}
              </div>
              <p className="text-xs text-gray-300 mt-1.5">
                {recovery.ownerConfirmed
                  ? `Confirmed at ${new Date(
                      recovery.ownerConfirmedAt
                    ).toLocaleString()}`
                  : "Awaiting owner confirmation that the item was handed over."}
              </p>
            </div>

            <div
              className={`rounded-xl border p-4 ${
                recovery.claimantConfirmed
                  ? "border-emerald-400/30 bg-emerald-500/10"
                  : "border-white/10 bg-black/30"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">
                  Claimant (Receipt)
                </span>
                {recovery.claimantConfirmed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <span className="text-xs text-amber-300">Pending</span>
                )}
              </div>
              <p className="text-xs text-gray-300 mt-1.5">
                {recovery.claimantConfirmed
                  ? `Confirmed at ${new Date(
                      recovery.claimantConfirmedAt
                    ).toLocaleString()}`
                  : "Awaiting claimant confirmation that the item was received."}
              </p>
            </div>
          </div>

          {recovery.status === "completed" && (
            <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 p-4 text-sm text-emerald-100">
              Handover completed at{" "}
              <strong>
                {new Date(recovery.completedAt).toLocaleString()}
              </strong>
              . Both parties have confirmed.
            </div>
          )}

          {recovery.status === "cancelled" && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-100 flex items-start gap-2.5">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <div>
                <p>
                  Cancelled by{" "}
                  <strong>{recovery.cancellation?.cancelledByRole || "participant"}</strong>.
                </p>
                {recovery.cancellation?.reason && (
                  <p className="text-xs text-rose-200 mt-1">
                    Reason: {recovery.cancellation.reason}
                  </p>
                )}
              </div>
            </div>
          )}

          {recovery.status === "manual_review" && (
            <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 p-4 text-sm text-orange-100">
              This recovery is currently held in <strong>manual review</strong>.
            </div>
          )}

          {!isTerminal && recovery.status !== "manual_review" && (
            <div className="space-y-4 border-t border-white/10 pt-4">
              {recovery.canConfirm ? (
                <div className="space-y-3">
                  <input
                    type="text"
                    maxLength={300}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Optional handover note (e.g., met at campus reception)"
                    disabled={submitting}
                    className="w-full rounded-lg border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white placeholder-gray-500 focus:border-emerald-400 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleConfirm}
                      disabled={submitting}
                      className="inline-flex items-center gap-2 rounded-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-white transition"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {submitting
                        ? "Confirming..."
                        : recovery.role === "owner"
                        ? "Confirm Item Handed Over"
                        : "Confirm Item Received"}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowCancelBox((v) => !v)}
                      disabled={submitting}
                      className="rounded-full border border-rose-400/30 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-sm font-medium text-rose-200 transition"
                    >
                      Cancel Handover
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-indigo-200">
                    You have already confirmed your side. Waiting for the other
                    party.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCancelBox((v) => !v)}
                    disabled={submitting}
                    className="rounded-full border border-rose-400/30 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-medium text-rose-200 transition"
                  >
                    Cancel Handover
                  </button>
                </div>
              )}

              {showCancelBox && (
                <div className="rounded-xl border border-rose-500/25 bg-black/35 p-4 space-y-3">
                  <input
                    type="text"
                    maxLength={300}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Reason for cancellation (optional)"
                    disabled={submitting}
                    className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-rose-400 focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleCancel}
                      disabled={submitting}
                      className="rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      {submitting ? "Cancelling..." : "Confirm Cancellation"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCancelBox(false)}
                      disabled={submitting}
                      className="rounded-full bg-white/10 hover:bg-white/20 px-4 py-1.5 text-xs text-gray-200"
                    >
                      Keep Active
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
