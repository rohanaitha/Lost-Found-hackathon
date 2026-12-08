import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { MapPin, Calendar } from "lucide-react";
import usePrefersReducedMotion from "./useReducedMotion";

// Named phases, choreographed with independent durations so the loop
// reads as one continuous story rather than static states popping in.
const PHASES = [
  { name: "idle", duration: 500 },
  { name: "lost-in", duration: 1300 },
  { name: "found-in", duration: 1300 },
  { name: "scan", duration: 900 },
  { name: "match", duration: 1400 },
  { name: "converge", duration: 900 },
  { name: "reunited", duration: 1900 },
  { name: "dissolve", duration: 700 },
];

function useIsCompact() {
  const [compact, setCompact] = useState(
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    setCompact(mq.matches);
    const handler = (e) => setCompact(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return compact;
}

function usePhaseSequence(paused, reduced) {
  const [phase, setPhase] = useState(reduced ? 6 : 0);

  useEffect(() => {
    if (reduced || paused) return undefined;
    let cancelled = false;
    let timer;
    let i = phase;
    const tick = () => {
      timer = setTimeout(() => {
        if (cancelled) return;
        i = (i + 1) % PHASES.length;
        setPhase(i);
        tick();
      }, PHASES[i].duration);
    };
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, reduced]);

  return phase;
}

const PARTICLES = Array.from({ length: 9 }).map((_, i) => ({
  id: i,
  left: `${(i * 41 + 6) % 100}%`,
  top: `${(i * 29 + 8) % 100}%`,
  size: 2 + (i % 3),
  duration: 7 + (i % 5),
  delay: i * 0.35,
}));

function Phone({ tint }) {
  const tints = {
    rose: { ring: "rgba(251,113,133,0.35)", glow: "rgba(251,113,133,0.28)", edge: "border-rose-300/25" },
    emerald: { ring: "rgba(52,211,153,0.35)", glow: "rgba(52,211,153,0.26)", edge: "border-emerald-300/25" },
    cyan: { ring: "rgba(45,212,191,0.4)", glow: "rgba(45,212,191,0.3)", edge: "border-cyan-200/30" },
  };
  const c = tints[tint];
  return (
    <div className="relative flex items-center justify-center">
      <div className="absolute h-32 w-32 rounded-full blur-[40px]" style={{ background: c.glow }} />
      <div
        className={`relative h-32 w-16 rounded-[1.2rem] border ${c.edge} bg-gradient-to-b from-white/[0.08] to-white/[0.01] p-1 backdrop-blur-sm sm:h-40 sm:w-20`}
        style={{ boxShadow: `0 0 30px -8px ${c.ring}` }}
      >
        <div className="h-full w-full rounded-[0.9rem] bg-gradient-to-b from-[#141419] via-[#0c0c10] to-[#08080a]">
          <div className="mx-auto mt-1.5 h-1 w-5 rounded-full bg-black/60" />
          <div
            className="mx-2 mt-3 h-[70%] rounded-md opacity-80"
            style={{ background: `linear-gradient(160deg, ${c.ring}, transparent 60%)` }}
          />
        </div>
      </div>
    </div>
  );
}

function StatusTag({ label, tone }) {
  const tones = {
    rose: "border-rose-400/25 bg-rose-500/10 text-rose-300",
    emerald: "border-emerald-400/25 bg-emerald-500/10 text-emerald-300",
    violet: "border-violet-400/25 bg-violet-500/10 text-violet-300",
    cyan: "border-cyan-300/25 bg-cyan-500/10 text-cyan-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[9px] font-semibold tracking-[0.2em] ${tones[tone]}`}
    >
      {label}
    </span>
  );
}

function AttributeChip({ icon: Icon, label, value, visible, delay }) {
  return (
    <motion.div
      animate={{ opacity: visible ? 1 : 0, y: visible ? 0 : 8 }}
      transition={{ duration: 0.35, delay: visible ? delay : 0 }}
      className="pointer-events-none flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 backdrop-blur-md"
    >
      {Icon && <Icon className="h-2.5 w-2.5 text-violet-300" />}
      <span className="text-[8px] font-medium tracking-widest text-gray-500">{label}</span>
      <span className="text-[10px] font-semibold text-white">{value}</span>
    </motion.div>
  );
}

export default function HeroCinematicScene() {
  const reduced = usePrefersReducedMotion();
  const compact = useIsCompact();
  const [paused, setPaused] = useState(false);
  const phase = usePhaseSequence(paused, reduced);
  const name = PHASES[phase].name;

  const lostVisible = name !== "idle" && name !== "dissolve";
  const foundVisible = !["idle", "lost-in", "dissolve"].includes(name);
  const converging = name === "converge";
  const reunited = name === "reunited";
  const matching = name === "match";

  const visibleOffset = compact ? 80 : 108;
  const convergeOffset = compact ? 60 : 84;
  const entranceOffset = compact ? 150 : 190;
  const lostX = converging ? -convergeOffset : lostVisible ? -visibleOffset : -entranceOffset;
  const foundX = converging ? convergeOffset : foundVisible ? visibleOffset : entranceOffset;
  const lostRotate = name === "lost-in" ? -10 : converging ? -3 : -2;
  const foundRotate = name === "found-in" ? 10 : converging ? 3 : 2;
  const lostOpacity = lostVisible && !reunited ? 1 : 0;
  const foundOpacity = foundVisible && !reunited ? 1 : 0;

  const showBeam = name === "scan" || name === "match";
  const label = name === "match" ? "MATCH FOUND" : null;

  return (
    <div
      className="relative flex h-[440px] w-full max-w-lg items-center justify-center sm:h-[500px]"
      style={{ perspective: 1200 }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div
        className="pointer-events-none absolute h-80 w-80 rounded-full blur-[110px] transition-colors duration-[1400ms]"
        style={{
          background: reunited
            ? "rgba(45,212,191,0.22)"
            : name === "match"
              ? "rgba(139,92,246,0.24)"
              : "rgba(139,92,246,0.14)",
        }}
      />

      {!reduced && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[32px]">
          {PARTICLES.map((p) => (
            <motion.span
              key={p.id}
              className="absolute rounded-full bg-white/20"
              style={{ left: p.left, top: p.top, width: p.size, height: p.size }}
              animate={{ y: [0, -14, 0], opacity: [0.15, 0.5, 0.15] }}
              transition={{ duration: p.duration, delay: p.delay, repeat: Infinity, ease: "easeInOut" }}
            />
          ))}
        </div>
      )}

      <motion.div
        className="pointer-events-none absolute h-80 w-80 rounded-full border border-white/10"
        animate={reduced ? {} : { rotate: 360 }}
        transition={{ duration: 46, repeat: Infinity, ease: "linear" }}
      />
      <motion.div
        className="pointer-events-none absolute h-96 w-96 rounded-full border border-dashed border-white/5"
        animate={reduced ? {} : { rotate: -360 }}
        transition={{ duration: 64, repeat: Infinity, ease: "linear" }}
      />

      <div className="relative flex h-full w-full items-center justify-center" style={{ transformStyle: "preserve-3d" }}>
        <motion.div
          className="absolute flex flex-col items-center gap-2"
          animate={{ x: lostX, opacity: lostOpacity, rotateY: lostRotate }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
          style={{ zIndex: 2 }}
        >
          <StatusTag label="LOST" tone="rose" />
          <Phone tint="rose" />
        </motion.div>

        <motion.div
          className="absolute flex flex-col items-center gap-2"
          animate={{ x: foundX, opacity: foundOpacity, rotateY: foundRotate }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
          style={{ zIndex: 1 }}
        >
          <StatusTag label="FOUND" tone="emerald" />
          <Phone tint="emerald" />
        </motion.div>

        {/* The two reports merge into one unified record — a cross-fade,
            not a literal overlap, so nothing ever reads as illegible. */}
        <motion.div
          className="absolute flex flex-col items-center gap-2"
          animate={{ opacity: reunited ? 1 : 0, scale: reunited ? 1 : 0.9 }}
          transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          style={{ zIndex: 3 }}
        >
          <StatusTag label="REUNITED" tone="cyan" />
          <Phone tint="cyan" />
        </motion.div>

        <motion.div
          className="absolute h-px w-32 origin-center bg-gradient-to-r from-transparent via-violet-400/80 to-transparent sm:w-40"
          animate={{ scaleX: showBeam ? 1 : 0, opacity: showBeam ? 1 : 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
        />

        <div className="pointer-events-none absolute -bottom-6 flex items-center gap-2 sm:-bottom-8">
          <AttributeChip icon={MapPin} label="LOCATION" value="Hyderabad" visible={matching} delay={0.1} />
          <AttributeChip icon={Calendar} label="DATE" value="Aug 09" visible={matching} delay={0.25} />
        </div>

        <AnimatePresence>
          {reunited && (
            <motion.div
              key="burst"
              className="pointer-events-none absolute h-28 w-28 rounded-full border border-cyan-300/40"
              initial={{ opacity: 0.6, scale: 0.4 }}
              animate={{ opacity: 0, scale: 2.2 }}
              transition={{ duration: 1.3, ease: "easeOut" }}
            />
          )}
        </AnimatePresence>

        <div className="pointer-events-none absolute -bottom-16 flex items-center justify-center sm:-bottom-20">
          <AnimatePresence mode="wait">
            {label && (
              <motion.span
                key={label}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.4 }}
                className="text-xs font-semibold tracking-[0.25em] text-violet-300"
              >
                {label}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
