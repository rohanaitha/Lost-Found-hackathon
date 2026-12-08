import React from "react";
import { motion } from "framer-motion";
import { Search, Smartphone, IdCard, KeyRound, Backpack, Headphones, Wallet } from "lucide-react";

const PREVIEW_REPORTS = [
  { icon: Smartphone, title: "iPhone 15", status: "FOUND", location: "Hyderabad" },
  { icon: Wallet, title: "Leather Wallet", status: "LOST", location: "Bengaluru" },
  { icon: KeyRound, title: "Car Keys", status: "FOUND", location: "Chennai" },
  { icon: IdCard, title: "ID Card", status: "LOST", location: "Pune" },
  { icon: Backpack, title: "Backpack", status: "FOUND", location: "Mumbai" },
  { icon: Headphones, title: "Earbuds", status: "LOST", location: "Delhi" },
];

function StatusBadge({ status }) {
  const isFound = status === "FOUND";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-semibold tracking-widest ${
        isFound ? "bg-emerald-500/10 text-emerald-300" : "bg-rose-500/10 text-rose-300"
      }`}
    >
      {status}
    </span>
  );
}

export default function ProductPreview() {
  return (
    <section className="relative px-6 py-16 lg:px-10 lg:py-20">
      <div className="mx-auto max-w-5xl text-center">
        <motion.h2
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.6 }}
          className="text-4xl font-semibold tracking-tight text-white sm:text-5xl"
        >
          Inside the network.
        </motion.h2>
        <motion.p
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.5, delay: 0.1 }}
          className="mx-auto mt-4 max-w-md text-gray-500"
        >
          A quick look at the dashboard where reports live, get discovered,
          and get matched.
        </motion.p>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 40, scale: 0.97 }}
        whileInView={{ opacity: 1, y: 0, scale: 1 }}
        viewport={{ once: true, margin: "-120px" }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        className="relative mx-auto mt-16 max-w-4xl"
      >
        <div className="pointer-events-none absolute inset-x-10 -top-10 h-40 rounded-full bg-violet-700/10 blur-[100px]" />

        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c10] shadow-[0_40px_100px_-30px_rgba(0,0,0,0.8)]">
          {/* window chrome */}
          <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3">
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <div className="ml-3 flex-1">
              <div className="mx-auto flex max-w-xs items-center gap-2 rounded-full border border-white/[0.06] bg-white/[0.02] px-3 py-1 text-[11px] text-gray-500">
                <Search className="h-3 w-3" /> Search reports…
              </div>
            </div>
          </div>

          {/* preview label */}
          <div className="border-b border-white/[0.06] bg-white/[0.015] px-5 py-2 text-left text-[10px] font-medium uppercase tracking-widest text-gray-600">
            Product preview
          </div>

          {/* body */}
          <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-3">
            {PREVIEW_REPORTS.map((r, i) => {
              const Icon = r.icon;
              return (
                <motion.div
                  key={r.title}
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-60px" }}
                  transition={{ duration: 0.4, delay: i * 0.06 }}
                  className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5 text-left"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.03]">
                      <Icon className="h-4 w-4 text-gray-400" strokeWidth={1.5} />
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  <p className="mt-3 text-xs font-semibold text-white">{r.title}</p>
                  <p className="mt-0.5 text-[11px] text-gray-500">{r.location}</p>
                </motion.div>
              );
            })}
          </div>
        </div>
      </motion.div>
    </section>
  );
}
