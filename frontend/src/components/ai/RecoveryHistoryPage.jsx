import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Handshake,
  RefreshCw,
} from "lucide-react";
import Navbar from "../Navbar";
import StatusBadge from "./StatusBadge";
import RecoveryPanel from "./RecoveryPanel";
import { extractApiError, fetchMyRecoveries } from "../../api/aiApi";

const RECOVERY_FILTER_OPTIONS = [
  "",
  "pending_handover",
  "owner_confirmed",
  "claimant_confirmed",
  "completed",
  "cancelled",
  "manual_review",
];

export default function RecoveryHistoryPage() {
  const navigate = useNavigate();
  const [recoveries, setRecoveries] = useState([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [expandedId, setExpandedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadRecoveries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchMyRecoveries({
        status: statusFilter || undefined,
      });
      setRecoveries(list);
    } catch (err) {
      setError(extractApiError(err, "Failed to load recovery history."));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadRecoveries();
  }, [loadRecoveries]);

  const handleUpdatedRecovery = (updated) => {
    if (!updated?.recoveryId) return;
    setRecoveries((prev) =>
      prev.map((r) => (r.recoveryId === updated.recoveryId ? updated : r))
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <Navbar />

      <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div>
            <button
              type="button"
              onClick={() => navigate("/ai-matches")}
              className="inline-flex items-center gap-2 text-xs text-gray-400 hover:text-white mb-3"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to AI Match Center
            </button>
            <div className="flex items-center gap-2.5">
              <Handshake className="w-6 h-6 text-emerald-400" />
              <h1 className="text-3xl font-extrabold">Recovery History</h1>
            </div>
            <p className="text-sm text-gray-400 mt-1">
              Track mutual handover confirmations, cancellations, and completed
              recoveries.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter recovery status"
              className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white"
            >
              <option value="">All Statuses</option>
              {RECOVERY_FILTER_OPTIONS.filter(Boolean).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={loadRecoveries}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-sm text-white"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>
              {error.code}: {error.message}
            </span>
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-32 rounded-2xl bg-white/[0.04] animate-pulse"
              />
            ))}
          </div>
        ) : recoveries.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-12 text-center space-y-3">
            <Handshake className="w-8 h-8 text-emerald-400 mx-auto opacity-75" />
            <h3 className="text-lg font-semibold text-white">
              No recovery records yet
            </h3>
            <p className="text-sm text-gray-400">
              Recoveries appear here once a matched claim passes ownership
              verification and initiates handover.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {recoveries.map((rec) => {
              const isExpanded = expandedId === rec.recoveryId;
              return (
                <div
                  key={rec.recoveryId}
                  className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={rec.status} />
                        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs capitalize text-gray-200">
                          {rec.category}
                        </span>
                        <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs uppercase text-sky-200">
                          Role: {rec.role}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400">
                        Owner confirmed: {rec.ownerConfirmed ? "Yes" : "No"} •
                        Claimant confirmed:{" "}
                        {rec.claimantConfirmed ? "Yes" : "No"} • Updated{" "}
                        {new Date(rec.updatedAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedId(isExpanded ? null : rec.recoveryId)
                        }
                        className="rounded-full bg-emerald-600/80 hover:bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white transition"
                      >
                        {isExpanded ? "Hide Actions" : "Manage Handover"}
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate(`/ai-matches/${rec.matchId}`)}
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-3.5 py-1.5 text-xs text-gray-200 transition"
                      >
                        Match Details
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="pt-2">
                      <RecoveryPanel
                        matchId={rec.matchId}
                        verificationStatus="passed"
                        initialRecovery={rec}
                        onRecoveryUpdated={handleUpdatedRecovery}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
