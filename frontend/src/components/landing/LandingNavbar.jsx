import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";

export default function LandingNavbar() {
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <motion.header
      initial={{ opacity: 0, y: -16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-x-0 top-0 z-50"
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        <div
          className={`mt-4 flex items-center justify-between rounded-2xl px-5 py-3 transition-all duration-500 ${
            scrolled
              ? "border border-white/10 bg-black/50 shadow-[0_8px_30px_-14px_rgba(0,0,0,0.7)] backdrop-blur-xl"
              : "border border-transparent bg-transparent"
          }`}
        >
          <button
            onClick={() => navigate("/")}
            className="text-[15px] font-semibold tracking-tight text-white"
          >
            Lost<span className="text-violet-400">&amp;</span>Found
          </button>
          <nav className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => navigate("/login")}
              className="rounded-full px-4 py-2 text-sm font-medium text-gray-300 transition hover:text-white"
            >
              Login
            </button>
            <button
              onClick={() => navigate("/register")}
              className="group relative overflow-hidden rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white transition hover:border-violet-400/40"
            >
              <span className="relative z-10">Register</span>
              <span className="absolute inset-0 -z-0 bg-violet-500/0 transition duration-300 group-hover:bg-violet-500/10" />
            </button>
          </nav>
        </div>
      </div>
    </motion.header>
  );
}
