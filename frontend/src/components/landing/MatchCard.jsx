import React from "react";
import { Smartphone, MapPin } from "lucide-react";

export default function MatchCard({
  status,
  title,
  location,
  glow = false,
  highlight = false,
  compact = false,
  className = "",
}) {
  const isFound = status === "FOUND";
  return (
    <div
      className={`shrink-0 rounded-2xl border backdrop-blur-xl transition-all duration-700 sm:w-56 sm:p-4 ${
        compact ? "w-28 p-2.5" : "w-36 p-3.5"
      } ${
        isFound
          ? "border-emerald-400/20 bg-emerald-500/[0.04]"
          : "border-rose-400/20 bg-rose-500/[0.04]"
      } ${glow ? "shadow-[0_0_44px_-14px_rgba(255,255,255,0.25)]" : ""} ${className}`}
    >
      <span
        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-[0.15em] ${
          isFound
            ? "bg-emerald-500/10 text-emerald-300"
            : "bg-rose-500/10 text-rose-300"
        }`}
      >
        {status}
      </span>

      <div className="mt-3 flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03]">
        <Smartphone className="h-4 w-4 text-gray-300" strokeWidth={1.75} />
      </div>

      <h4
        className={`mt-3 text-sm font-semibold transition-colors duration-500 ${
          highlight ? "text-white" : "text-gray-200"
        }`}
      >
        {title}
      </h4>
      <p
        className={`mt-1 flex items-center gap-1 text-xs transition-colors duration-500 ${
          highlight ? "text-violet-300" : "text-gray-500"
        }`}
      >
        <MapPin className="h-3 w-3" /> {location}
      </p>
    </div>
  );
}
