import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useInView } from "framer-motion";
import { CheckCircle2 } from "lucide-react";
import { JOURNEY_STAGES } from "./constants";
import usePrefersReducedMotion from "./useReducedMotion";
import MatchCard from "./MatchCard";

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

export default function JourneySection() {
  const ref = useRef(null);
  const inView = useInView(ref, { once: false, margin: "-100px" });
  const reduced = usePrefersReducedMotion();
  const compact = useIsCompact();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!inView || reduced) return undefined;
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % JOURNEY_STAGES.length);
    }, 1900);
    return () => clearInterval(id);
  }, [inView, reduced]);

  const stage = JOURNEY_STAGES[index];
  const key = stage.key;
  const lostIn = key === "LOST" || key === "FOUND" || key === "MATCHED";
  const foundIn = key === "FOUND" || key === "MATCHED";
  const converge = key === "MATCHED";
  const returned = key === "RETURNED";

  // MatchCard renders at 112px wide below the sm breakpoint and 224px wide
  // at/above it — offsets are sized off that real rendered width (not a
  // guess) so the two cards never touch or clip their text when converged.
  const restOffset = compact ? 78 : 130;
  const hiddenOffset = restOffset + (compact ? 60 : 90);
  const convergeOffset = compact ? 64 : 122;
  const beamWidth = compact ? 16 : 22;

  const lostX = converge ? -convergeOffset : lostIn ? -restOffset : -hiddenOffset;
  const foundX = converge ? convergeOffset : foundIn ? restOffset : hiddenOffset;
  const lostOpacity = returned ? 0 : lostIn ? 1 : 0;
  const foundOpacity = returned ? 0 : foundIn ? 1 : 0;

  return (
    <section
      ref={ref}
      data-journey-stage={key}
      className="relative flex min-h-[46vh] w-full flex-col items-center justify-center overflow-hidden px-6 py-16"
    >
      <div
        className="pointer-events-none absolute inset-0 -z-10 transition-colors duration-[1200ms]"
        style={{
          background: `radial-gradient(50% 65% at 50% 50%, ${stage.glow}, transparent 70%)`,
        }}
      />

      <AnimatePresence mode="wait">
        <motion.h2
          key={stage.key}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -24 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className={`text-6xl font-bold tracking-tight sm:text-8xl ${stage.text}`}
        >
          {stage.key}
        </motion.h2>
      </AnimatePresence>

      <AnimatePresence mode="wait">
        <motion.p
          key={`${stage.key}-line`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4, delay: 0.15 }}
          className="mt-6 text-gray-500"
        >
          {stage.line}
        </motion.p>
      </AnimatePresence>

      {!reduced && (
        <div className="relative mt-10 flex h-24 w-full max-w-xs items-center justify-center sm:h-28 sm:max-w-sm">
          <motion.div
            className="absolute"
            animate={{ x: lostX, opacity: lostOpacity }}
            transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          >
            <MatchCard
              status="LOST"
              title="Gadget"
              location="Hyderabad"
              compact={compact}
              highlight={converge}
              glow={converge}
            />
          </motion.div>

          <motion.div
            className="absolute"
            animate={{ x: foundX, opacity: foundOpacity }}
            transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          >
            <MatchCard
              status="FOUND"
              title="Gadget"
              location="Hyderabad"
              compact={compact}
              highlight={converge}
              glow={converge}
            />
          </motion.div>

          <motion.div
            className="absolute h-px origin-center bg-gradient-to-r from-transparent via-violet-400/80 to-transparent"
            style={{ width: beamWidth }}
            animate={{ scaleX: converge ? 1 : 0, opacity: converge ? 1 : 0 }}
            transition={{ duration: 0.5, ease: "easeOut" }}
          >
            {converge && !reduced && (
              <motion.span
                className="absolute -top-[3px] h-[7px] w-[7px] rounded-full bg-white/90"
                initial={{ left: "0%", opacity: 0 }}
                animate={{ left: ["0%", "100%"], opacity: [0, 1, 1, 0] }}
                transition={{ duration: 0.7, ease: "easeInOut" }}
              />
            )}
          </motion.div>

          <AnimatePresence>
            {converge && (
              <motion.div
                key="journey-burst"
                className="pointer-events-none absolute h-20 w-20 rounded-full border border-violet-300/40"
                initial={{ opacity: 0.6, scale: 0.4 }}
                animate={{ opacity: 0, scale: 2.2 }}
                transition={{ duration: 1, ease: "easeOut" }}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {returned && (
              <motion.div
                key="journey-returned"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.5 }}
                className="absolute flex flex-col items-center gap-1.5"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-cyan-300/30 bg-cyan-500/10">
                  <CheckCircle2 className="h-4 w-4 text-cyan-200" />
                </div>
                <span className="text-[10px] font-medium tracking-[0.2em] text-cyan-200/70">
                  DELIVERED
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <div className="mt-10 flex items-center gap-2">
        {JOURNEY_STAGES.map((s, i) => (
          <span
            key={s.key}
            className={`h-1.5 rounded-full transition-all duration-500 ${
              i === index ? `w-6 ${s.dot}` : "w-1.5 bg-white/15"
            }`}
          />
        ))}
      </div>
    </section>
  );
}
