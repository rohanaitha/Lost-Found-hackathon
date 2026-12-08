import React from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, Check } from "lucide-react";
import HeroCinematicScene from "./HeroCinematicScene";

export default function HeroExperience() {
  const navigate = useNavigate();

  return (
    <section className="relative overflow-hidden px-6 pb-14 pt-28 lg:px-10 lg:pt-32">
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-0 h-[600px] w-[900px] -translate-x-1/2 rounded-full bg-violet-700/10 blur-[140px]" />
      </div>

      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-16 lg:grid-cols-2">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: "easeOut" }}
        >
          <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-xs font-medium tracking-wide text-violet-300">
            A LIVING NETWORK FOR LOST &amp; FOUND
          </span>

          <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-tight text-white sm:text-6xl lg:text-6xl">
            Lost something?
            <br />
            <span className="text-gray-500">Let&apos;s bring it home.</span>
          </h1>

          <p className="mt-6 max-w-lg text-lg leading-relaxed text-gray-400">
            Lost items disappear every day — phones, wallets, keys, the
            things that matter. We help them find their way back.
          </p>

          <div className="mt-10 flex flex-wrap items-center gap-4">
            <button
              onClick={() => navigate("/register")}
              className="group inline-flex items-center gap-2 rounded-full bg-violet-500 px-6 py-3.5 text-sm font-semibold text-white shadow-[0_0_30px_-5px_rgba(139,92,246,0.6)] transition hover:bg-violet-400"
            >
              Get Started
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
            </button>
            <button
              onClick={() => navigate("/login")}
              className="rounded-full border border-white/10 px-6 py-3.5 text-sm font-medium text-gray-300 transition hover:border-white/25 hover:text-white"
            >
              I already have an account
            </button>
          </div>

          <div className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-sm text-gray-500">
            <span className="inline-flex items-center gap-2">
              <Check className="h-4 w-4 text-violet-400" /> Easy reporting
            </span>
            <span className="inline-flex items-center gap-2">
              <Check className="h-4 w-4 text-violet-400" /> Community driven
            </span>
            <span className="inline-flex items-center gap-2">
              <Check className="h-4 w-4 text-violet-400" /> Fast matching
            </span>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.8, ease: "easeOut", delay: 0.1 }}
          className="flex justify-center lg:justify-end"
        >
          <HeroCinematicScene />
        </motion.div>
      </div>
    </section>
  );
}
