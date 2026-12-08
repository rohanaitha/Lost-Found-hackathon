import React, { useEffect, useRef } from "react";
import { motion, useMotionValue, useSpring, useTransform, AnimatePresence } from "framer-motion";
import { Smartphone, KeyRound, Wallet, Headphones, IdCard } from "lucide-react";

// Virtual coordinate space is 0-100 on both axes (percentage-like), so the
// scene scales cleanly to whatever box it's placed in — a tall desktop
// column or a short mobile strip — without any pixel/aspect-ratio math.
// Connected items are kept in the right-hand strip and unconnected items
// in the far corners, so the network lines never cross the brand copy
// that sits left-of-center in the same column.
const ITEMS = [
  { key: "gadget", icon: Smartphone, x: 82, y: 14, depth: 1, delay: 0 },
  { key: "keys", icon: KeyRound, x: 92, y: 46, depth: 0.7, delay: 0.4 },
  { key: "earbuds", icon: Headphones, x: 80, y: 80, depth: 0.65, delay: 0.9 },
  { key: "wallet", icon: Wallet, x: 10, y: 10, depth: 0.5, delay: 1.3 },
  { key: "id", icon: IdCard, x: 8, y: 90, depth: 0.45, delay: 1.7 },
];

// wallet/id stay unconnected in the far corners — the left side of this
// column is where the brand copy lives, so no line ever routes through it.
const CONNECTIONS = [
  { a: "gadget", b: "keys", primary: true },
  { a: "keys", b: "earbuds", primary: false },
  { a: "earbuds", b: "gadget", primary: false },
];

const METEORS = [
  { top: "6%", left: "58%", rotate: -22, width: 70, duration: 1.1, delay: 1.5, gap: 7 },
  { top: "2%", left: "80%", rotate: -18, width: 56, duration: 0.9, delay: 4.5, gap: 8.5 },
  { top: "14%", left: "40%", rotate: -26, width: 60, duration: 1, delay: 7.5, gap: 9 },
];

function pointOf(key) {
  return ITEMS.find((i) => i.key === key);
}

function FloatingItem({ item, springX, springY, reduced, success }) {
  const Icon = item.icon;
  const px = useTransform(springX, (v) => v * item.depth * 3.2);
  const py = useTransform(springY, (v) => v * item.depth * 2.2);
  const blur = (1 - item.depth) * 2.6;

  return (
    <motion.div
      className="absolute"
      style={{
        left: `${item.x}%`,
        top: `${item.y}%`,
        x: reduced ? 0 : px,
        y: reduced ? 0 : py,
        zIndex: Math.round(item.depth * 10),
      }}
      animate={
        success
          ? { left: "50%", top: "50%", opacity: 0, scale: 0.4 }
          : { opacity: 1, scale: item.depth }
      }
      transition={{ duration: success ? 0.7 : 0.6, ease: [0.16, 1, 0.3, 1] }}
    >
      <motion.div
        animate={
          reduced || success
            ? {}
            : { y: [0, -8 * item.depth, 0], rotate: [0, item.depth > 0.7 ? 3 : -3, 0] }
        }
        transition={{
          duration: 5 + item.depth * 3,
          repeat: Infinity,
          ease: "easeInOut",
          delay: item.delay,
        }}
        style={{ filter: `blur(${blur}px)`, opacity: 0.4 + item.depth * 0.5 }}
        className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] backdrop-blur-md sm:h-12 sm:w-12"
      >
        <Icon className="h-4 w-4 text-violet-200 sm:h-5 sm:w-5" strokeWidth={1.5} />
      </motion.div>
    </motion.div>
  );
}

function NetworkLines({ connections, focusZone, reduced, success }) {
  return (
    <svg
      className="absolute inset-0 h-full w-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ zIndex: 1 }}
    >
      {connections.map((conn) => {
        const a = pointOf(conn.a);
        const b = pointOf(conn.b);
        const boosted = conn.primary && focusZone === "primary";
        const baseOpacity = success ? 0 : boosted ? 0.55 : focusZone ? 0.22 : 0.16;
        return (
          <g key={`${conn.a}-${conn.b}`}>
            <motion.line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={boosted ? "rgba(167,139,250,0.9)" : "rgba(255,255,255,0.5)"}
              strokeWidth={boosted ? 1.1 : 0.75}
              vectorEffect="non-scaling-stroke"
              animate={{ opacity: baseOpacity }}
              transition={{ duration: 0.6 }}
            />
            {!reduced && !success && (
              <motion.circle
                r={boosted ? 1.5 : 1.05}
                fill={boosted ? "#c4b5fd" : "#ffffff"}
                initial={{ cx: a.x, cy: a.y, opacity: 0 }}
                animate={{
                  cx: [a.x, b.x],
                  cy: [a.y, b.y],
                  opacity: [0, 0.9, 0.9, 0],
                }}
                transition={{
                  duration: boosted ? 2.4 : 3.2,
                  repeat: Infinity,
                  ease: "linear",
                  delay: a.delay,
                }}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Meteor({ meteor }) {
  return (
    <motion.div
      className="pointer-events-none absolute h-px origin-left"
      style={{
        top: meteor.top,
        left: meteor.left,
        width: meteor.width,
        rotate: meteor.rotate,
        background:
          "linear-gradient(90deg, rgba(255,255,255,0.85), rgba(196,181,253,0.25) 55%, transparent)",
      }}
      initial={{ opacity: 0, scaleX: 0.3 }}
      animate={{ opacity: [0, 0.8, 0], scaleX: [0.3, 1, 1], x: [0, meteor.width * 1.4] }}
      transition={{
        duration: meteor.duration,
        repeat: Infinity,
        repeatDelay: meteor.gap,
        delay: meteor.delay,
        ease: "easeIn",
      }}
    />
  );
}

export default function LoginScene({ compact = false, reduced = false, focusZone = null, success = false }) {
  const containerRef = useRef(null);
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const springX = useSpring(rawX, { stiffness: 40, damping: 14 });
  const springY = useSpring(rawY, { stiffness: 40, damping: 14 });

  useEffect(() => {
    if (reduced || compact) return undefined;
    const handleMove = (e) => {
      rawX.set(e.clientX / window.innerWidth - 0.5);
      rawY.set(e.clientY / window.innerHeight - 0.5);
    };
    window.addEventListener("mousemove", handleMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMove);
  }, [reduced, compact, rawX, rawY]);

  const items = compact ? ITEMS.filter((i) => ["gadget", "keys", "wallet"].includes(i.key)) : ITEMS;
  const connections = compact ? CONNECTIONS.slice(0, 1) : CONNECTIONS;
  const meteors = reduced ? [] : compact ? METEORS.slice(0, 1) : METEORS;

  const ambientOpacity = success ? 0.9 : focusZone === "primary" ? 0.55 : focusZone === "secondary" ? 0.4 : 0.28;
  const ambientColor =
    focusZone === "primary"
      ? "rgba(99,102,241,0.35)"
      : focusZone === "secondary"
        ? "rgba(139,92,246,0.28)"
        : "rgba(139,92,246,0.2)";

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden">
      {/* ambient glow — reacts to focus and success */}
      <motion.div
        className="pointer-events-none absolute left-1/2 top-1/2 h-[70%] w-[70%] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[100px]"
        animate={{ opacity: ambientOpacity, background: ambientColor }}
        transition={{ duration: 0.7 }}
      />

      <NetworkLines connections={connections} focusZone={focusZone} reduced={reduced} success={success} />

      {!success &&
        meteors.map((meteor, i) => <Meteor key={i} meteor={meteor} />)}

      {items.map((item) => (
        <FloatingItem
          key={item.key}
          item={item}
          springX={springX}
          springY={springY}
          reduced={reduced}
          success={success}
        />
      ))}

      <AnimatePresence>
        {success && (
          <motion.div
            key="flash"
            className="pointer-events-none absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.5, 0] }}
            transition={{ duration: 0.8, ease: "easeOut" }}
            style={{
              background:
                "radial-gradient(circle at 50% 50%, rgba(196,181,253,0.5), transparent 65%)",
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
