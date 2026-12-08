import React, { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  MapPin,
  Sparkles,
} from "lucide-react";
import Navbar from "../Navbar";
import StatusBadge from "./StatusBadge";
import VerificationPanel from "./VerificationPanel";
import RecoveryPanel from "./RecoveryPanel";
import {
  extractApiError,
  fetchMatchById,
  fetchRecoveryById,
  fetchReportAnalysis,
} from "../../api/aiApi";

function ReportSummaryCard({ label, report }) {
  if (!report) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-gray-400">
        {label}: Report summary unavailable.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-violet-300">
          {label}
        </span>
        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs uppercase text-gray-200">
          {report.reportType}
        </span>
      </div>

      {report.imageUrl && (
        <img
          src={report.imageUrl}
          alt={report.title}
          className="w-full h-44 object-contain rounded-xl bg-black/40 border border-white/10"
        />
      )}

      <h3 className="text-lg font-bold text-white">{report.title}</h3>
      {report.description && (
        <p className="text-sm text-gray-300 whitespace-pre-line">
          {report.description}
        </p>
      )}

      <div className="flex flex-wrap gap-4 text-xs text-gray-400 pt-1">
        {report.location && (
          <span className="inline-flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5 text-violet-300" />
            {report.location}
          </span>
        )}
        {report.date && (
          <span className="inline-flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5 text-violet-300" />
            {String(report.date).slice(0, 10)}
          </span>
        )}
      </div>
    </div>
  );
}

export default function MatchDetailPage() {
  const { matchId } = useParams();
  const navigate = useNavigate();

  const [match, setMatch] = useState(null);
  const [foundAnalysis, setFoundAnalysis] = useState(null);
  const [verificationSession, setVerificationSession] = useState(null);
  const [recovery, setRecovery] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const m = await fetchMatchById(matchId);
      setMatch(m);

      // Load public-safe AI summary and any existing recovery in parallel
      const [analysisRes, recoveryRes] = await Promise.allSettled([
        m?.category && m?.foundReportId
          ? fetchReportAnalysis(m.category, m.foundReportId)
          : Promise.resolve(null),
        fetchRecoveryById(`rec_${matchId}`),
      ]);

      if (analysisRes.status === "fulfilled") {
        setFoundAnalysis(analysisRes.value);
      }
      if (recoveryRes.status === "fulfilled") {
        setRecovery(recoveryRes.value);
      }
    } catch (err) {
      setError(extractApiError(err, "Failed to load match details."));
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  const effectiveVerificationStatus =
    verificationSession?.status || (recovery ? "passed" : null);

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <Navbar />

      <main className="max-w-6xl mx-auto px-4 py-8 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate("/ai-matches")}
            className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 px-4 py-2 text-sm text-white transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to AI Matches
          </button>

          <button
            type="button"
            onClick={() => navigate("/ai-recovery")}
            className="rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-sm text-gray-200 transition"
          >
            Recovery History
          </button>
        </div>

        {loading ? (
          <div className="space-y-4">
            <div className="h-40 rounded-2xl bg-white/[0.04] animate-pulse" />
            <div className="h-64 rounded-2xl bg-white/[0.04] animate-pulse" />
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
            <div>
              <p className="font-semibold">
                {error.code}: {error.message}
              </p>
              <button
                type="button"
                onClick={loadDetails}
                className="mt-3 rounded-full bg-white/10 hover:bg-white/20 px-4 py-1.5 text-xs text-white"
              >
                Retry
              </button>
            </div>
          </div>
        ) : (
          match && (
            <>
              {/* Match Header & Score Breakdown */}
              <section className="rounded-2xl border border-violet-400/25 bg-gradient-to-br from-slate-900 to-violet-950/30 p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/20 border border-violet-400/30 px-3.5 py-1 text-sm font-bold text-violet-200">
                      <Sparkles className="w-4 h-4" />
                      {Math.round(Number(match.score || 0) * 100)}% Match Score
                    </span>
                    <span className="rounded-full bg-white/10 px-3 py-1 text-xs capitalize text-gray-200">
                      {match.category}
                    </span>
                    <span className="rounded-full bg-sky-500/15 px-3 py-1 text-xs text-sky-200">
                      Your role: {match.role}
                    </span>
                  </div>
                  <StatusBadge status={match.status} />
                </div>

                <p className="text-base text-gray-100 leading-relaxed">
                  {match.explanation}
                </p>

                {Array.isArray(match.matchedFields) &&
                  match.matchedFields.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {match.matchedFields.map((f) => (
                        <span
                          key={f}
                          className="rounded-full bg-white/10 px-3 py-1 text-xs text-gray-200"
                        >
                          Matched: {f}
                        </span>
                      ))}
                    </div>
                  )}

                {match.scoreBreakdown && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10">
                    {Object.entries(match.scoreBreakdown).map(([dim, val]) => (
                      <div
                        key={dim}
                        className="rounded-xl bg-black/30 border border-white/10 p-3"
                      >
                        <div className="text-[11px] text-gray-400 capitalize">
                          {dim.replace(/([A-Z])/g, " $1")}
                        </div>
                        <div className="text-sm font-bold text-white mt-0.5">
                          {val === null || val === undefined
                            ? "Not provided"
                            : `${Math.round(Number(val) * 100)}%`}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {foundAnalysis?.analysis?.summary && (
                  <div className="rounded-xl border border-white/10 bg-black/25 p-4 text-xs text-gray-300">
                    <span className="font-semibold text-violet-300">
                      Public AI Item Summary ({foundAnalysis.analysisMode}):{" "}
                    </span>
                    {foundAnalysis.analysis.summary}
                  </div>
                )}
              </section>

              {/* Side-by-side Reports */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <ReportSummaryCard
                  label={
                    match.role === "claimant"
                      ? "Your Lost Report"
                      : "Claimant's Lost Report"
                  }
                  report={match.lostReport}
                />
                <ReportSummaryCard
                  label={
                    match.role === "owner"
                      ? "Your Found Report"
                      : "Matched Found Report"
                  }
                  report={match.foundReport}
                />
              </div>

              {/* Phase 3 Ownership Verification */}
              <VerificationPanel
                matchId={match.matchId}
                matchRole={match.role}
                onVerificationUpdated={setVerificationSession}
              />

              {/* Phase 4 Mutual Recovery & Handover */}
              <RecoveryPanel
                matchId={match.matchId}
                verificationStatus={effectiveVerificationStatus}
                initialRecovery={recovery}
                onRecoveryUpdated={setRecovery}
              />
            </>
          )
        )}
      </main>
    </div>
  );
}
