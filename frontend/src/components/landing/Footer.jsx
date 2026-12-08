import React from "react";
import { useNavigate } from "react-router-dom";

export default function Footer() {
  const navigate = useNavigate();
  return (
    <footer className="border-t border-white/5 px-6 py-10 lg:px-10">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 sm:flex-row">
        <div className="text-sm font-semibold text-white">
          Lost<span className="text-violet-400">&amp;</span>Found
        </div>
        <div className="flex items-center gap-6 text-sm text-gray-500">
          <button onClick={() => navigate("/")} className="hover:text-white">
            Home
          </button>
          <button onClick={() => navigate("/login")} className="hover:text-white">
            Login
          </button>
          <button onClick={() => navigate("/register")} className="hover:text-white">
            Register
          </button>
        </div>
        <div className="text-xs text-gray-600">
          © {new Date().getFullYear()} Lost&amp;Found
        </div>
      </div>
    </footer>
  );
}
