import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence, useInView, useMotionValue } from "framer-motion";
import {
  Smartphone,
  Wallet,
  KeyRound,
  Headphones,
  IdCard,
  Backpack,
  Search,
  Sparkles,
  MapPin,
  Calendar,
  Handshake,
} from "lucide-react";
import usePrefersReducedMotion from "./useReducedMotion";
import MatchCard from "./MatchCard";
import NetworkBackdrop from "./NetworkBackdrop";

// Choreographed, time-based phases — the section tells the story
// automatically, dwells on the match result, then loops back to the
// start and plays again, on repeat.
const PHASES = [
  { name: "buttons", duration: 1400 },
  { name: "transform", duration: 900 },
  { name: "worlds", duration: 700 },
  { name: "network", duration: 900 },
  { name: "focus", duration: 1600 },
  { name: "match", duration: 1200 },
  { name: "resolve", duration: 1400 },
  { name: "settled", duration: 2600 },
];

const HEADLINES = {
  buttons: "Every lost thing has a way home.",
  transform: "Let the search begin.",
  worlds: "Lost meets found.",
  network: "Somewhere, a match is waiting.",
  focus: "And then, the pieces align.",
  match: "MATCH FOUND",
  resolve: "One less thing lost.",
  settled: "One less thing lost.",
};

const LOST_ITEMS = [
  { key: "gadget", icon: Smartphone, label: "Gadget", x: -230, y: -100, depth: 1, delay: 0, special: true, keep: true },
  { key: "wallet", icon: Wallet, label: "Wallet", x: -310, y: 55, depth: 0.75, delay: 0.12, keep: true },
  { key: "keys", icon: KeyRound, label: "Keys", x: -160, y: 95, depth: 0.7, delay: 0.24, keep: true },
  { key: "earbuds", icon: Headphones, label: "Earbuds", x: -350, y: -35, depth: 0.55, delay: 0.36, keep: false },
  { key: "id", icon: IdCard, label: "ID Card", x: -200, y: 150, depth: 0.6, delay: 0.48, keep: false },
];

const FOUND_ITEMS = [
  { key: "gadget", icon: Smartphone, label: "Gadget", x: 230, y: -95, depth: 1, delay: 0, special: true, keep: true },
  { key: "keys", icon: KeyRound, label: "Keys", x: 170, y: 100, depth: 0.7, delay: 0.24, keep: true },
  { key: "wallet", icon: Wallet, label: "Wallet", x: 350, y: -30, depth: 0.6, delay: 0.36, keep: true },
  { key: "backpack", icon: Backpack, label: "Backpack", x: 320, y: 55, depth: 0.72, delay: 0.12, keep: false },
  { key: "id", icon: IdCard, label: "ID Card", x: 215, y: 155, depth: 0.55, delay: 0.48, keep: false },
];

function connectionGeometry(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return {
    length: Math.sqrt(dx * dx + dy * dy),
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}

const CONNECTIONS = [
  { a: LOST_ITEMS[0], b: FOUND_ITEMS[0], match: true },
  { a: LOST_ITEMS[2], b: FOUND_ITEMS[1], match: false },
  { a: LOST_ITEMS[1], b: FOUND_ITEMS[2], match: false },
].map((c) => ({ ...c, geo: connectionGeometry(c.a, c.b) }));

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

function usePhaseSequence(active) {
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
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
  }, [active]);
  return phase;
}

function TiltButton({ children, onClick, className }) {
  const rx = useMotionValue(0);
  const ry = useMotionValue(0);
  const handleMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    ry.set(px * 8);
    rx.set(-py * 8);
  };
  const reset = () => {
    rx.set(0);
    ry.set(0);
  };
  return (
    <motion.button
      type="button"
      onClick={onClick}
      onMouseMove={handleMove}
      onMouseLeave={reset}
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 800 }}
      className={className}
    >
      {children}
    </motion.button>
  );
}

function ItemNode({ item, side, phaseName, compact, reduced, originX }) {
  const [hovered, setHovered] = useState(false);
  const scaleFactor = compact ? 0.42 : 1;
  const restX = item.x * scaleFactor;
  const restY = item.y * scaleFactor;
  const origin = side === "lost" ? -originX : originX;

  const preBurst = phaseName === "buttons";
  const isSettled = phaseName === "settled";

  // The focused gadget pair is pulled to a fixed, explicit separation
  // (not a fraction of its resting position) so it never depends on the
  // stage size — a fraction shrinks to less than the card's own width on
  // narrow viewports and the "Gadget" labels start overlapping.
  const matchOffsetX = compact ? 84 : 120;
  const matchOffsetY = compact ? -6 : -10;
  const focusOffsetX = compact ? 100 : 150;
  const focusOffsetY = compact ? -20 : -30;
  const sign = side === "lost" ? -1 : 1;

  const targetX = preBurst
    ? origin
    : item.special && phaseName === "match"
      ? sign * matchOffsetX
      : item.special && phaseName === "focus"
        ? sign * focusOffsetX
        : restX;
  const targetY = preBurst
    ? 0
    : item.special && phaseName === "match"
      ? matchOffsetY
      : item.special && phaseName === "focus"
        ? focusOffsetY
        : restY;

  const dimmed = !item.special && (phaseName === "focus" || phaseName === "match" || phaseName === "resolve");
  const hiddenAtResolve = item.special && (phaseName === "resolve" || phaseName === "settled");
  const opacity = preBurst || isSettled ? 0 : hiddenAtResolve ? 0 : dimmed ? 0.15 : 1;

  const scaleTarget = preBurst ? 0.2 : item.depth * (phaseName === "match" && item.special ? 1.2 : phaseName === "focus" && item.special ? 1.1 : 1);
  const blur = (1 - item.depth) * 3;
  const Icon = item.icon;

  return (
    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ zIndex: item.special ? 5 : 2 }}>
      <motion.div
        animate={{ x: targetX, y: targetY, opacity }}
        transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1], delay: phaseName === "transform" ? item.delay : 0 }}
      >
        <motion.div
          animate={reduced || preBurst ? {} : { y: [0, -6 * item.depth, 0] }}
          transition={{ duration: 3 + item.depth * 2, repeat: Infinity, ease: "easeInOut" }}
        >
          <motion.button
            type="button"
            tabIndex={-1}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            animate={{ scale: hovered ? scaleTarget * 1.2 : scaleTarget }}
            style={{ filter: `blur(${hovered ? 0 : blur}px)` }}
            className={`flex flex-col items-center gap-1.5 rounded-2xl border p-2.5 backdrop-blur-md transition-colors duration-500 ${
              side === "lost"
                ? "border-rose-400/15 bg-rose-500/[0.04]"
                : "border-emerald-400/15 bg-emerald-500/[0.04]"
            } ${item.special ? "ring-1 ring-white/10" : ""}`}
          >
            <Icon
              className={`h-4 w-4 ${side === "lost" ? "text-rose-300" : "text-emerald-300"}`}
              strokeWidth={1.5}
            />
            <span
              className={`whitespace-nowrap text-[9px] font-medium text-gray-400 transition-opacity duration-300 ${
                hovered || item.special ? "opacity-100" : "opacity-0"
              }`}
            >
              {item.label}
            </span>
          </motion.button>
        </motion.div>
      </motion.div>
    </div>
  );
}

function Connection({ conn, phaseName, compact, reduced }) {
  const scaleFactor = compact ? 0.42 : 1;
  const { length, angle } = conn.geo;

  const active = ["network", "focus", "match"].includes(phaseName);
  const isMatch = conn.match;
  const opacity = !active
    ? 0
    : phaseName === "network"
      ? 0.5
      : phaseName === "focus"
        ? isMatch
          ? 0.9
          : 0.12
        : isMatch
          ? 1
          : 0;

  return (
    <div className="absolute left-1/2 top-1/2" style={{ zIndex: 1 }}>
      <motion.div
        className="absolute h-px origin-left"
        style={{
          x: conn.a.x * scaleFactor,
          y: conn.a.y * scaleFactor,
          width: length * scaleFactor,
          rotate: angle,
        }}
        animate={{ opacity, scaleX: active ? 1 : 0 }}
        transition={{ duration: 0.7, ease: "easeOut" }}
      >
        <div
          className={`h-full w-full bg-gradient-to-r ${
            isMatch && phaseName === "match"
              ? "from-violet-300/0 via-violet-300 to-violet-300/0"
              : "from-white/0 via-white/40 to-white/0"
          }`}
        />
        {active && !reduced && (
          <motion.span
            className="absolute -top-[3px] h-[7px] w-[7px] rounded-full bg-white/80"
            animate={{ left: ["0%", "100%"] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "linear", delay: conn.a.delay || 0 }}
          />
        )}
      </motion.div>
    </div>
  );
}

function AttributeChip({ icon: Icon, label, value, visible, delay }) {
  return (
    <motion.div
      animate={{ opacity: visible ? 1 : 0, y: visible ? 0 : 8 }}
      transition={{ duration: 0.35, delay: visible ? delay : 0 }}
      className="pointer-events-none flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 backdrop-blur-md"
    >
      {Icon && <Icon className="h-3 w-3 text-violet-300" />}
      <span className="text-[9px] font-medium tracking-widest text-gray-500">{label}</span>
      <span className="text-[11px] font-semibold text-white">{value}</span>
    </motion.div>
  );
}

export default function LostFoundNetwork() {
  const navigate = useNavigate();
  const reduced = usePrefersReducedMotion();
  const compact = useIsCompact();
  const sectionRef = useRef(null);
  const inView = useInView(sectionRef, { margin: "-100px" });

  const phase = usePhaseSequence(inView && !reduced);
  const name = reduced ? "focus" : PHASES[phase].name;

  const originX = compact ? 78 : 320;
  const isRest = name === "buttons";
  const isSettled = name === "settled";
  const buttonScale = isRest ? 1 : isSettled ? 0.34 : 0.58;
  const buttonOpacity = isRest ? 1 : isSettled ? 0 : 0.5;

  const attr1 = name === "focus" || name === "match";

  const lostItems = compact ? LOST_ITEMS.filter((i) => i.keep) : LOST_ITEMS;
  const foundItems = compact ? FOUND_ITEMS.filter((i) => i.keep) : FOUND_ITEMS;

  return (
    <section
      ref={sectionRef}
      data-phase={name}
      className="relative px-6 py-16 lg:px-10 lg:py-20"
    >
      <div className="pointer-events-none absolute inset-0 -z-10 flex justify-center">
        <div className="h-72 w-[700px] rounded-full bg-violet-700/10 blur-[140px]" />
      </div>

      {/* Fixed-height reserve so shorter/longer headlines (1 vs 2 lines)
          and the subtext mounting/unmounting never shift the stage below. */}
      <div className="mx-auto flex min-h-[130px] max-w-2xl flex-col items-center justify-center text-center sm:min-h-[160px]">
        <AnimatePresence mode="wait">
          <motion.h2
            key={HEADLINES[name]}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.45 }}
            className="text-4xl font-semibold tracking-tight text-white sm:text-5xl"
          >
            {HEADLINES[name]}
          </motion.h2>
        </AnimatePresence>
        <motion.p
          animate={{ opacity: isRest ? 1 : 0 }}
          transition={{ duration: 0.35, delay: isRest ? 0.1 : 0 }}
          className="mx-auto mt-4 max-w-md text-gray-500"
        >
          Lost or found — where does your story begin?
        </motion.p>
      </div>

      <div
        className="relative mx-auto mt-16 h-[420px] max-w-5xl sm:h-[520px]"
        style={{ perspective: 1400 }}
      >
        <div className="relative h-full w-full" style={{ transformStyle: "preserve-3d" }}>
          <NetworkBackdrop
            compact={compact}
            reduced={reduced}
            calm={name === "buttons" || name === "settled"}
          />

          {/* Buttons — always present, always clickable, shrink to become
              the network's two origin points during the story. */}
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ zIndex: 10, pointerEvents: isSettled ? "none" : "auto" }}
          >
            <motion.div
              animate={{ x: -originX, scale: buttonScale, opacity: buttonOpacity }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            >
              <TiltButton
                onClick={() => navigate("/register")}
                className="flex w-36 flex-col items-center gap-2.5 rounded-3xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center backdrop-blur-xl sm:w-64 sm:gap-3 sm:px-6 sm:py-8"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-rose-400/20 bg-rose-500/10 sm:h-10 sm:w-10">
                  <Search className="h-4 w-4 text-rose-300" />
                </div>
                <h3 className="text-xs font-semibold tracking-tight text-white sm:text-lg">
                  I LOST SOMETHING
                </h3>
                <p className="hidden text-xs text-gray-500 sm:block">
                  Tell us what&apos;s missing.
                </p>
              </TiltButton>
            </motion.div>
          </div>

          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ zIndex: 10, pointerEvents: isSettled ? "none" : "auto" }}
          >
            <motion.div
              animate={{ x: originX, scale: buttonScale, opacity: buttonOpacity }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            >
              <TiltButton
                onClick={() => navigate("/register")}
                className="flex w-36 flex-col items-center gap-2.5 rounded-3xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center backdrop-blur-xl sm:w-64 sm:gap-3 sm:px-6 sm:py-8"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-400/20 bg-emerald-500/10 sm:h-10 sm:w-10">
                  <Sparkles className="h-4 w-4 text-emerald-300" />
                </div>
                <h3 className="text-xs font-semibold tracking-tight text-white sm:text-lg">
                  I FOUND SOMETHING
                </h3>
                <p className="hidden text-xs text-gray-500 sm:block">
                  Help it find its way home.
                </p>
              </TiltButton>
            </motion.div>
          </div>

          {CONNECTIONS.map((conn) => (
            <Connection
              key={`${conn.a.key}-${conn.b.key}`}
              conn={conn}
              phaseName={name}
              compact={compact}
              reduced={reduced}
            />
          ))}

          {lostItems.map((item) => (
            <ItemNode
              key={item.key}
              item={item}
              side="lost"
              phaseName={name}
              compact={compact}
              reduced={reduced}
              originX={originX}
            />
          ))}
          {foundItems.map((item) => (
            <ItemNode
              key={item.key}
              item={item}
              side="found"
              phaseName={name}
              compact={compact}
              reduced={reduced}
              originX={originX}
            />
          ))}

          {/* Match attributes + label, centered on the focused gadgets */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 flex-col items-center gap-2" style={{ marginTop: compact ? 60 : 90, zIndex: 6 }}>
            <AttributeChip icon={Smartphone} label="ITEM" value="Gadget" visible={attr1} delay={0.1} />
            <AttributeChip icon={MapPin} label="LOCATION" value="Hyderabad" visible={attr1} delay={0.35} />
            <AttributeChip icon={Calendar} label="DATE" value="Aug 09" visible={attr1} delay={0.6} />
          </div>

          <AnimatePresence>
            {name === "match" && (
              <motion.span
                key="match-found"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.4 }}
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 text-xs font-semibold tracking-[0.3em] text-violet-300"
                style={{ marginTop: compact ? -110 : -150, zIndex: 6 }}
              >
                MATCH FOUND
              </motion.span>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {name === "match" && (
              <motion.div
                key="burst"
                className="pointer-events-none absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border border-violet-300/40"
                initial={{ opacity: 0.6, scale: 0.4 }}
                animate={{ opacity: 0, scale: 2.4 }}
                transition={{ duration: 1.1, ease: "easeOut" }}
                style={{ zIndex: 4 }}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {name === "resolve" && (
              <motion.p
                key="resolve"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.5 }}
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-lg font-medium text-gray-300 sm:text-xl"
                style={{ zIndex: 6 }}
              >
                Back where it belongs.
              </motion.p>
            )}
          </AnimatePresence>

          {/* Resting frame — the story dwells here on the match result,
              then fades out and loops back to the start. */}
          <AnimatePresence>
            {name === "settled" && (
              <motion.div
                key="settled"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-8"
                style={{ zIndex: 8 }}
              >
                <div className="flex items-center gap-3 sm:gap-16">
                  <MatchCard status="LOST" title="Gadget" location="Hyderabad" highlight glow compact={compact} />
                  <div className="flex flex-col items-center gap-2">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-violet-400/30 bg-violet-500/10 sm:h-12 sm:w-12">
                      <Handshake className="h-4 w-4 text-violet-300 sm:h-5 sm:w-5" />
                    </div>
                    <span className="hidden whitespace-nowrap text-xs font-semibold tracking-widest text-violet-300 sm:block">
                      MATCH FOUND
                    </span>
                  </div>
                  <MatchCard status="FOUND" title="Gadget" location="Hyderabad" highlight glow compact={compact} />
                </div>
                <p className="text-gray-500">One less thing lost.</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
