import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import axios from "axios";
import BACKEND_URL from "../config";
import GalaxyScene from "./auth/GalaxyScene";
import usePrefersReducedMotion from "./landing/useReducedMotion";

function Login() {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pass, setPass] = useState("");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const [alertMsg, setAlertMsg] = useState("");
  const [alertType, setAlertType] = useState(""); // success | error

  const navigate = useNavigate();
  const reduced = usePrefersReducedMotion();
  const headingRef = useRef(null);
  const panelRef = useRef(null);

  const showAlert = (msg, type) => {
    setAlertMsg(msg);
    setAlertType(type);
    setTimeout(() => setAlertMsg(""), 2500);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await axios.post(`${BACKEND_URL}/register`, {
        Username: username,
        Password: password,
        Email: email,
        Pass: pass,
      });

      if (response.status === 200) {
        showAlert("Account created. Redirecting to login.", "success");
        setSuccess(true);
        setUsername("");
        setEmail("");
        setPassword("");
        setPass("");

        setTimeout(() => {
          navigate("/login");
        }, 1800);
      }
    } catch (err) {
      const errorMsg = err.response?.data?.msg || "Registration failed!";
      showAlert(errorMsg, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#08080b] text-white">
      {/* galaxy backdrop — one shared fixed layer behind the entire page */}
      <GalaxyScene
        reduced={reduced}
        success={success}
        headingRef={headingRef}
        panelRef={panelRef}
      />

      {/* film-grain texture, matching the landing page surface */}
      <div
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.03] mix-blend-overlay"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
          backgroundSize: "3px 3px",
        }}
      />

      {/* toast */}
      <AnimatePresence>
        {alertMsg && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.35 }}
            className={`fixed left-1/2 top-6 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border px-5 py-2.5 text-sm font-medium backdrop-blur-xl ${
              alertType === "success"
                ? "border-emerald-400/20 bg-emerald-500/10 text-emerald-300"
                : "border-rose-400/20 bg-rose-500/10 text-rose-300"
            }`}
          >
            {alertType === "success" ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <AlertCircle className="h-4 w-4" />
            )}
            {alertMsg}
          </motion.div>
        )}
      </AnimatePresence>

      {/* top bar */}
      <div className="relative z-20 mx-auto flex max-w-7xl items-center justify-between px-6 py-6 lg:px-10">
        <button
          onClick={() => navigate("/")}
          className="text-[15px] font-semibold tracking-tight text-white"
        >
          Lost<span className="text-violet-400">&amp;</span>Found
        </button>
        <button
          onClick={() => navigate("/login")}
          className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white transition hover:border-violet-400/40"
        >
          Login
        </button>
      </div>

      <div className="relative z-10 mx-auto grid max-w-7xl grid-cols-1 gap-10 px-6 pb-16 lg:grid-cols-2 lg:items-center lg:gap-16 lg:px-10 lg:pb-0 lg:pt-4 lg:min-h-[calc(100vh-104px)]">
        {/* LEFT — story + cinematic network (desktop only) */}
        <div className="relative hidden lg:flex lg:h-full lg:min-h-[560px] lg:flex-col lg:justify-center">
          <div ref={headingRef} className="relative z-10 max-w-md">
            <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-xs font-medium tracking-wide text-violet-300">
              A LIVING NETWORK FOR LOST &amp; FOUND
            </span>
            <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-tight text-white">
              Join the search.
            </h1>
            <p className="mt-6 max-w-sm text-lg leading-relaxed text-gray-400">
              Every recovered item starts with someone reporting it.
            </p>
          </div>
        </div>

        {/* RIGHT — register panel */}
        <div className="mx-auto w-full max-w-md py-10 lg:py-0">
          {/* mobile-only heading */}
          <div className="mb-8 lg:hidden">
            <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-xs font-medium tracking-wide text-violet-300">
              A LIVING NETWORK FOR LOST &amp; FOUND
            </span>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.05] tracking-tight text-white">
              Join the search.
            </h1>
            <p className="mt-3 text-gray-400">
              Every recovered item starts with someone reporting it.
            </p>
          </div>

          <motion.div
            ref={panelRef}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)] backdrop-blur-xl sm:p-10"
          >
            <p className="text-xs font-semibold tracking-[0.2em] text-violet-300">
              CREATE ACCOUNT
            </p>
            <p className="mt-2 text-gray-500">Start reporting in minutes.</p>

            <form onSubmit={handleSubmit} className="mt-7 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-500">
                    Username
                  </label>
                  <input
                    type="text"
                    placeholder="Choose a username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-white placeholder-gray-600 outline-none transition focus:border-violet-400/40 focus:bg-white/[0.05]"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-500">
                    Email
                  </label>
                  <input
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-white placeholder-gray-600 outline-none transition focus:border-violet-400/40 focus:bg-white/[0.05]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-500">
                    Password
                  </label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-white placeholder-gray-600 outline-none transition focus:border-violet-400/40 focus:bg-white/[0.05]"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-500">
                    Confirm password
                  </label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-white placeholder-gray-600 outline-none transition focus:border-violet-400/40 focus:bg-white/[0.05]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="group flex w-full items-center justify-center gap-2 rounded-full bg-violet-500 py-3.5 text-sm font-semibold text-white shadow-[0_0_30px_-5px_rgba(139,92,246,0.6)] transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating account
                  </>
                ) : (
                  <>
                    Create account
                    <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
                  </>
                )}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-gray-500">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => navigate("/login")}
                className="text-violet-300 transition hover:text-violet-200"
              >
                Login
              </button>
            </p>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export default Login;
