import React from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";

export default function FinalCTA() {
  const navigate = useNavigate();
  return (
    <section className="relative px-6 py-16 lg:px-10 lg:py-20">
      <div className="pointer-events-none absolute inset-0 -z-10 flex justify-center">
        <div className="h-64 w-[700px] rounded-full bg-violet-700/15 blur-[120px]" />
      </div>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.6 }}
        className="mx-auto max-w-3xl rounded-3xl border border-white/10 bg-white/[0.03] px-8 py-16 text-center backdrop-blur-xl"
      >
        <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Ready to find what you&apos;ve lost?
        </h2>
        <p className="mx-auto mt-4 max-w-md text-gray-400">
          Start your search. Report an item. Help someone get theirs back.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <button
            onClick={() => navigate("/register")}
            className="group inline-flex items-center gap-2 rounded-full bg-violet-500 px-7 py-3.5 text-sm font-semibold text-white shadow-[0_0_30px_-5px_rgba(139,92,246,0.6)] transition hover:bg-violet-400"
          >
            Get Started
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </button>
          <button
            onClick={() => navigate("/register")}
            className="rounded-full border border-white/10 px-7 py-3.5 text-sm font-medium text-gray-300 transition hover:border-white/25 hover:text-white"
          >
            I found something
          </button>
        </div>
      </motion.div>
    </section>
  );
}
