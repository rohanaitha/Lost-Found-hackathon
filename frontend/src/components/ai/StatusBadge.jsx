import React from "react";

const STATUS_STYLES = {
  pending: "bg-amber-500/15 text-amber-300 border-amber-400/30",
  passed: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
  failed: "bg-rose-500/15 text-rose-300 border-rose-400/30",
  expired: "bg-slate-500/20 text-slate-300 border-slate-400/30",
  manual_review: "bg-orange-500/15 text-orange-300 border-orange-400/30",
  pending_handover: "bg-sky-500/15 text-sky-300 border-sky-400/30",
  owner_confirmed: "bg-indigo-500/15 text-indigo-300 border-indigo-400/30",
  claimant_confirmed: "bg-violet-500/15 text-violet-300 border-violet-400/30",
  completed: "bg-emerald-500/20 text-emerald-200 border-emerald-400/40",
  cancelled: "bg-rose-500/15 text-rose-300 border-rose-400/30",
};

const STATUS_LABELS = {
  pending: "Pending",
  passed: "Verified (Passed)",
  failed: "Failed",
  expired: "Expired",
  manual_review: "Manual Review",
  pending_handover: "Pending Handover",
  owner_confirmed: "Owner Confirmed",
  claimant_confirmed: "Claimant Confirmed",
  completed: "Recovery Completed",
  cancelled: "Cancelled",
};

export default function StatusBadge({ status, className = "" }) {
  const key = String(status || "").toLowerCase();
  const style =
    STATUS_STYLES[key] || "bg-white/10 text-gray-200 border-white/20";
  const label = STATUS_LABELS[key] || status || "Unknown";

  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold tracking-wide ${style} ${className}`}
    >
      {label}
    </span>
  );
}
