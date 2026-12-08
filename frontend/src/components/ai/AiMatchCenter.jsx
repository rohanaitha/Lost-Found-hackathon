import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  Handshake,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Navbar from "../Navbar";
import StatusBadge from "./StatusBadge";
import {
  analyzeReport,
  extractApiError,
  fetchMyMatches,
  fetchMyPosts,
  recomputeReportMatches,
} from "../../api/aiApi";

const CATEGORIES = ["", "accessories", "clothes", "docs", "electronics", "jewellery"];

export default function AiMatchCenter() {
  const navigate = useNavigate();
  const [matches, setMatches] = useState([]);
  const [myPosts, setMyPosts] = useState([]);
  const [roleFilter, setRoleFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedPostKey, setSelectedPostKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncingPost, setSyncingPost] = useState(false);
  const [error, setError] = useState(null);
  const [syncMessage, setSyncMessage] = useState("");

  const loadMatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMyMatches({
        role: roleFilter || undefined,
        category: categoryFilter || undefined,
        status: statusFilter || undefined,
      });
      setMatches(data);
    } catch (err) {
      setError(extractApiError(err, "Failed to load AI matches."));
    } finally {
      setLoading(false);
    }
  }, [roleFilter, categoryFilter, statusFilter]);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    fetchMyPosts()
      .then((posts) => {
        setMyPosts(posts);
        if (posts.length > 0) {
          setSelectedPostKey(`${posts[0].category}:${posts[0]._id}`);
        }
      })
      .catch(() => {
        // Non-blocking if user has no posts or unauthenticated
      });
  }, []);

  const handleAnalyzeAndRecompute = async () => {
    if (!selectedPostKey || syncingPost) return;
    const [cat, id] = selectedPostKey.split(":");
    if (!cat || !id) return;

    setSyncingPost(true);
    setError(null);
    setSyncMessage("");

    try {
      try {
        await analyzeReport(cat, id);
      } catch (analyzeErr) {
        const parsed = extractApiError(analyzeErr);
        // Continue with deterministic match recompute even if Gemini is skipped/unavailable
        if (parsed.status === 401 || parsed.status === 403) {
          throw analyzeErr;
        }
      }

      const res = await recomputeReportMatches(cat, id);
      setSyncMessage(
        `Scanned ${res.candidatesScanned} opposite-type candidate(s); found ${res.matchesFound} match(es).`
      );
      await loadMatches();
    } catch (err) {
      setError(extractApiError(err, "Failed to analyze and recompute matches."));
    } finally {
      setSyncingPost(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 py-8 space-y-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1 text-xs font-semibold text-violet-300 mb-3">
              <Sparkles className="w-3.5 h-3.5" />
              AI Match Intelligence
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight">
              AI Match Center
            </h1>
            <p className="text-sm text-gray-400 mt-1">
              Ranked AI candidate matches separated from the public report feed.
              Select a match to review evidence, verify ownership, or track
              handover.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/ai-recovery")}
              className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-4 py-2 text-sm font-semibold text-emerald-200 transition"
            >
              <Handshake className="w-4 h-4" />
              Recovery History
            </button>
            <button
              type="button"
              onClick={loadMatches}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-sm text-white transition"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Manual AI Analysis & Match Recompute Toolbar */}
        {myPosts.length > 0 && (
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Cpu className="w-5 h-5 text-violet-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Run AI Analysis &amp; Refresh Matches for Your Report
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Re-check a report if an image analysis finished later or new
                  reports were posted.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={selectedPostKey}
                onChange={(e) => setSelectedPostKey(e.target.value)}
                className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
              >
                {myPosts.map((p) => (
                  <option key={p._id} value={`${p.category}:${p._id}`}>
                    [{p.reportType?.toUpperCase()}]{" "}
                    {p.itemName || p.otherItem || p.itemCategory} ({p.category})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAnalyzeAndRecompute}
                disabled={syncingPost}
                className="inline-flex items-center gap-2 rounded-full bg-violet-600 hover:bg-violet-500 disabled:opacity-50 px-4 py-2 text-sm font-semibold text-white transition"
              >
                <Sparkles className="w-4 h-4" />
                {syncingPost ? "Running AI..." : "Analyze & Find Matches"}
              </button>
            </div>
          </section>
        )}

        {syncMessage && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            {syncMessage}
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            aria-label="Filter by role"
            className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white"
          >
            <option value="">All Roles</option>
            <option value="claimant">My Lost Reports (Claimant)</option>
            <option value="owner">Items I Found (Owner)</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white"
          >
            <option value="">All Categories</option>
            {CATEGORIES.filter(Boolean).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
          </select>
        </div>

        {/* Error state */}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <div>
              <span className="font-semibold">{error.code}: </span>
              <span>{error.message}</span>
            </div>
          </div>
        )}

        {/* Match List */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-52 rounded-2xl border border-white/10 bg-white/[0.03] animate-pulse"
              />
            ))}
          </div>
        ) : matches.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-12 text-center space-y-3">
            <Sparkles className="w-8 h-8 text-violet-400 mx-auto opacity-75" />
            <h3 className="text-lg font-semibold text-white">
              No AI matches found yet
            </h3>
            <p className="text-sm text-gray-400 max-w-md mx-auto">
              AI matches appear automatically when opposite-type reports in the
              same category share overlapping evidence. Use &ldquo;Analyze &amp;
              Find Matches&rdquo; above or submit a detailed report from Home.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {matches.map((match) => {
              const scorePct = Math.round(Number(match.score || 0) * 100);
              const counterpartyReport =
                match.role === "claimant"
                  ? match.foundReport
                  : match.lostReport;

              return (
                <article
                  key={match.matchId}
                  className="rounded-2xl border border-violet-400/20 bg-gradient-to-br from-slate-900 via-slate-900 to-violet-950/30 p-6 flex flex-col justify-between gap-5 shadow-lg hover:border-violet-400/40 transition"
                >
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-violet-500/20 border border-violet-400/30 px-3 py-1 text-xs font-bold text-violet-200">
                          {scorePct}% AI Match
                        </span>
                        <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs capitalize text-gray-200">
                          {match.category}
                        </span>
                        <span className="rounded-full bg-sky-500/15 px-2.5 py-1 text-xs text-sky-200">
                          {match.role === "claimant"
                            ? "Your Lost Claim"
                            : "Item You Found"}
                        </span>
                      </div>
                      <StatusBadge status={match.status} />
                    </div>

                    <div className="flex items-start gap-4">
                      {counterpartyReport?.imageUrl && (
                        <img
                          src={counterpartyReport.imageUrl}
                          alt={counterpartyReport.title || "Matched item"}
                          className="w-20 h-20 rounded-xl object-cover border border-white/15 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="text-lg font-bold text-white truncate">
                          {counterpartyReport?.title || "Matched Item"}
                        </h3>
                        {counterpartyReport?.location && (
                          <p className="text-xs text-gray-400 flex items-center gap-1 mt-1">
                            <MapPin className="w-3.5 h-3.5 text-violet-300" />
                            {counterpartyReport.location}
                          </p>
                        )}
                        <p className="text-sm text-gray-200 mt-2 leading-relaxed">
                          {match.explanation}
                        </p>
                      </div>
                    </div>

                    {Array.isArray(match.matchedFields) &&
                      match.matchedFields.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {match.matchedFields.map((field) => (
                            <span
                              key={field}
                              className="rounded-md bg-white/[0.07] border border-white/10 px-2 py-0.5 text-[11px] text-gray-300"
                            >
                              {field}
                            </span>
                          ))}
                        </div>
                      )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                    <span className="text-xs text-gray-400">
                      Updated {new Date(match.updatedAt).toLocaleString()}
                    </span>

                    <button
                      type="button"
                      onClick={() => navigate(`/ai-matches/${match.matchId}`)}
                      className="inline-flex items-center gap-2 rounded-full bg-violet-600 hover:bg-violet-500 px-4 py-2 text-xs font-semibold text-white transition"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {match.canStartVerification
                        ? "Verify Ownership"
                        : "Open Match Details"}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
