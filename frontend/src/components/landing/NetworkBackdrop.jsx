import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Smartphone,
  Wallet,
  KeyRound,
  Headphones,
  IdCard,
  Backpack,
  Watch,
  Glasses,
} from "lucide-react";

const CITY_POOL = [
  "Hyderabad",
  "Bengaluru",
  "Chennai",
  "Mumbai",
  "Delhi",
  "Pune",
  "Kochi",
  "Kolkata",
];

const ITEM_ICONS = [Smartphone, Wallet, KeyRound, Headphones, IdCard, Backpack, Watch, Glasses];

const CLUSTERS = [
  { cx: 9, cy: 15 },
  { cx: 91, cy: 17 },
  { cx: 8, cy: 85 },
  { cx: 92, cy: 83 },
];

const random = (min, max) => min + Math.random() * (max - min);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const jitter = (v, range, min = 3, max = 97) => clamp(v + random(-range, range), min, max);

// Fixed slot offsets around a cluster center so a city and an item never
// land close enough to collide — small random jitter is added on top for
// variety, but the base separation is guaranteed, not left to chance.
const CITY_SLOTS = [
  { dx: -6, dy: -5 },
  { dx: 6, dy: 5 },
];
const ITEM_SLOTS = [
  { dx: 6, dy: -6 },
  { dx: -6, dy: 6 },
];

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildNetwork(compact) {
  const clusterCount = compact ? 2 : 4;
  const clusters = CLUSTERS.slice(0, clusterCount);
  const cityNames = shuffle(CITY_POOL);
  const icons = shuffle(ITEM_ICONS);

  const cities = [];
  const items = [];
  const connections = [];
  const orbitals = [];

  let cityIdx = 0;
  let itemIdx = 0;

  clusters.forEach((cluster, ci) => {
    const citiesInCluster = compact ? 1 : 2;
    const itemsInCluster = compact ? 1 : 2;
    const clusterCityKeys = [];
    const clusterItemKeys = [];

    for (let i = 0; i < citiesInCluster; i++) {
      const key = `city-${ci}-${i}`;
      const slot = CITY_SLOTS[i % CITY_SLOTS.length];
      cities.push({
        key,
        label: cityNames[cityIdx % cityNames.length],
        x: jitter(cluster.cx + slot.dx, 1.5),
        y: jitter(cluster.cy + slot.dy, 1.5),
        baseline: 0.1 + Math.random() * 0.14,
        floatDelay: random(0, 3),
      });
      cityIdx++;
      clusterCityKeys.push(key);
    }

    for (let i = 0; i < itemsInCluster; i++) {
      const key = `item-${ci}-${i}`;
      const slot = ITEM_SLOTS[i % ITEM_SLOTS.length];
      items.push({
        key,
        Icon: icons[itemIdx % icons.length],
        x: jitter(cluster.cx + slot.dx, 1.5),
        y: jitter(cluster.cy + slot.dy, 1.5),
        depth: 0.3 + Math.random() * 0.5,
        floatDelay: random(0, 3),
      });
      itemIdx++;
      clusterItemKeys.push(key);
    }

    clusterItemKeys.forEach((ik) => {
      const ct = clusterCityKeys[Math.floor(Math.random() * clusterCityKeys.length)];
      connections.push({ from: ik, to: ct });
    });
    if (clusterItemKeys.length > 1) {
      connections.push({ from: clusterItemKeys[0], to: clusterItemKeys[1] });
    }

    orbitals.push({
      id: `orbit-${ci}`,
      cx: cluster.cx,
      cy: cluster.cy,
      rx: 7 + Math.random() * 5,
      ry: 5 + Math.random() * 4,
      rotate: -25 + Math.random() * 50,
    });
  });

  return { cities, items, connections, orbitals };
}

const METEOR_TINTS = {
  white:
    "linear-gradient(90deg, transparent, rgba(255,255,255,0.28) 45%, rgba(255,255,255,0.9))",
  blue: "linear-gradient(90deg, transparent, rgba(147,197,253,0.28) 45%, rgba(191,219,254,0.85))",
  violet:
    "linear-gradient(90deg, transparent, rgba(196,181,253,0.28) 45%, rgba(221,214,254,0.85))",
};
const METEOR_TINT_NAMES = Object.keys(METEOR_TINTS);

function buildMeteors(count) {
  return Array.from({ length: count }, (_, i) => {
    const trBl = i % 2 === 0;
    const x1 = trBl ? 55 + Math.random() * 40 : Math.random() * 35;
    const y1 = Math.random() * 18;
    const x2 = trBl ? Math.random() * 35 : 55 + Math.random() * 40;
    const y2 = 78 + Math.random() * 22;
    return {
      id: i,
      x1,
      y1,
      x2,
      y2,
      length: 16 + Math.random() * 18,
      duration: 2.6 + Math.random() * 2.2,
      delay: 0.6 + i * 1.3 + Math.random() * 1.8,
      gap: 5 + Math.random() * 8,
      peak: 0.3 + Math.random() * 0.4,
      tint: METEOR_TINT_NAMES[i % METEOR_TINT_NAMES.length],
    };
  });
}

function Meteor({ meteor }) {
  const angle = (Math.atan2(meteor.y2 - meteor.y1, meteor.x2 - meteor.x1) * 180) / Math.PI;
  return (
    <motion.div
      className="pointer-events-none absolute h-px -translate-x-1/2 -translate-y-1/2"
      style={{
        width: meteor.length,
        rotate: angle,
        zIndex: 3,
        background: METEOR_TINTS[meteor.tint],
      }}
      initial={{ left: `${meteor.x1}%`, top: `${meteor.y1}%`, opacity: 0 }}
      animate={{
        left: [`${meteor.x1}%`, `${meteor.x2}%`],
        top: [`${meteor.y1}%`, `${meteor.y2}%`],
        opacity: [0, meteor.peak, meteor.peak, 0],
      }}
      transition={{
        duration: meteor.duration,
        repeat: Infinity,
        repeatDelay: meteor.gap,
        delay: meteor.delay,
        ease: "linear",
        opacity: { duration: meteor.duration, times: [0, 0.2, 0.75, 1], ease: "linear" },
      }}
    />
  );
}

function Stars({ count, reduced }) {
  const stars = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        id: i,
        x: random(0, 100),
        y: random(0, 100),
        size: random(0.5, 1.4),
        opacity: random(0.05, 0.32),
        duration: random(3, 7),
        delay: random(0, 5),
      })),
    [count],
  );
  return (
    <div className="pointer-events-none absolute inset-0">
      {stars.map((s) => (
        <motion.span
          key={s.id}
          className="absolute rounded-full bg-white"
          style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.size, height: s.size }}
          initial={{ opacity: s.opacity }}
          animate={reduced ? {} : { opacity: [s.opacity, s.opacity + 0.2, s.opacity] }}
          transition={{ duration: s.duration, delay: s.delay, repeat: Infinity, ease: "easeInOut" }}
        />
      ))}
    </div>
  );
}

function useAmbientStory(connections, reduced) {
  const [story, setStory] = useState(null);
  const prevRef = useRef(null);

  useEffect(() => {
    if (reduced || connections.length === 0) return undefined;
    const timers = [];
    const schedule = (fn, ms) => timers.push(setTimeout(fn, ms));

    function playStory() {
      let conn = connections[Math.floor(Math.random() * connections.length)];
      if (connections.length > 1) {
        let tries = 0;
        while (conn === prevRef.current && tries < 5) {
          conn = connections[Math.floor(Math.random() * connections.length)];
          tries++;
        }
      }
      prevRef.current = conn;
      const id = `${Date.now()}-${Math.random()}`;

      setStory({ id, conn, phase: "detect" });
      schedule(() => setStory((s) => (s?.id === id ? { ...s, phase: "draw" } : s)), 450);
      schedule(() => setStory((s) => (s?.id === id ? { ...s, phase: "spark" } : s)), 450 + 800);
      schedule(() => setStory((s) => (s?.id === id ? { ...s, phase: "settle" } : s)), 450 + 800 + 650);
      schedule(() => {
        setStory((s) => (s?.id === id ? null : s));
        schedule(playStory, random(5000, 9000));
      }, 450 + 800 + 650 + 900);
    }

    schedule(playStory, random(2200, 3800));
    return () => timers.forEach(clearTimeout);
  }, [reduced, connections]);

  return story;
}

export default function NetworkBackdrop({ compact, reduced, calm }) {
  const scene = useMemo(() => buildNetwork(compact), [compact]);
  const { cities, items, connections, orbitals } = scene;
  const cityByKey = useMemo(() => Object.fromEntries(cities.map((c) => [c.key, c])), [cities]);
  const itemByKey = useMemo(() => Object.fromEntries(items.map((it) => [it.key, it])), [items]);
  const meteors = useMemo(() => (reduced ? [] : buildMeteors(compact ? 4 : 8)), [reduced, compact]);

  const story = useAmbientStory(connections, reduced);

  const pointFor = (key) => cityByKey[key] || itemByKey[key];

  const isActive = (key) => !!story && (story.conn.from === key || story.conn.to === key);

  return (
    <motion.div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      animate={{ opacity: calm ? 0.55 : 1 }}
      transition={{ duration: 1.4 }}
      style={{ zIndex: 0 }}
    >
      <Stars count={compact ? 55 : 110} reduced={reduced} />

      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        {orbitals.map((o) => (
          <ellipse
            key={o.id}
            cx={o.cx}
            cy={o.cy}
            rx={o.rx}
            ry={o.ry}
            transform={`rotate(${o.rotate} ${o.cx} ${o.cy})`}
            fill="none"
            stroke="rgba(180,190,235,0.09)"
            strokeWidth="0.12"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {connections.map((c, i) => {
          const a = pointFor(c.from);
          const b = pointFor(c.to);
          if (!a || !b) return null;
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="rgba(180,190,235,0.08)"
              strokeWidth="0.6"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        {story && story.phase !== "detect" && (
          <motion.line
            x1={pointFor(story.conn.from)?.x}
            y1={pointFor(story.conn.from)?.y}
            x2={pointFor(story.conn.to)?.x}
            y2={pointFor(story.conn.to)?.y}
            stroke="rgba(216,224,255,0.8)"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: story.phase === "settle" ? 0 : 0.8 }}
            transition={{
              pathLength: { duration: 0.8, ease: "easeInOut" },
              opacity: { duration: story.phase === "settle" ? 0.9 : 0.35 },
            }}
          />
        )}
        {story && story.phase === "spark" && (
          <motion.circle
            r={0.7}
            fill="#eef0ff"
            initial={{
              cx: pointFor(story.conn.from)?.x,
              cy: pointFor(story.conn.from)?.y,
              opacity: 0,
            }}
            animate={{
              cx: [pointFor(story.conn.from)?.x, pointFor(story.conn.to)?.x],
              cy: [pointFor(story.conn.from)?.y, pointFor(story.conn.to)?.y],
              opacity: [0, 1, 1, 0],
            }}
            transition={{ duration: 0.6, ease: "easeInOut" }}
          />
        )}
      </svg>

      {!reduced && meteors.map((m) => <Meteor key={m.id} meteor={m} />)}

      {items.map((item) => {
        const Icon = item.Icon;
        const active = isActive(item.key);
        const blur = Math.max(0, (1 - item.depth) * 1.4);
        return (
          <motion.div
            key={item.key}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${item.x}%`, top: `${item.y}%`, zIndex: 2, filter: blur ? `blur(${blur}px)` : undefined }}
            animate={reduced ? {} : { y: [0, -5 * item.depth, 0] }}
            transition={{ duration: 4 + item.depth * 2, delay: item.floatDelay, repeat: Infinity, ease: "easeInOut" }}
          >
            <motion.div
              animate={{
                opacity: active ? 0.85 : 0.14 + item.depth * 0.16,
                scale: active ? 1.15 : 1,
              }}
              transition={{ duration: active ? 0.4 : 1 }}
              className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/[0.06] bg-black/15"
            >
              <Icon className="h-3 w-3 text-violet-200" strokeWidth={1.4} />
            </motion.div>
          </motion.div>
        );
      })}

      {cities.map((city) => {
        const active = isActive(city.key);
        return (
          <div
            key={city.key}
            className="absolute -translate-x-1/2 -translate-y-1/2 text-center"
            style={{ left: `${city.x}%`, top: `${city.y}%`, zIndex: 2 }}
          >
            <motion.div
              animate={{
                opacity: active ? 1 : city.baseline,
                scale: active ? 1.5 : 1,
                boxShadow: active ? "0 0 8px rgba(224,224,255,0.8)" : "0 0 0 rgba(0,0,0,0)",
              }}
              transition={{ duration: active ? 0.4 : 1 }}
              className="mx-auto h-1 w-1 rounded-full bg-white"
            />
            {!compact && (
              <motion.div
                animate={{ opacity: active ? 0.8 : city.baseline * 0.7 }}
                transition={{ duration: active ? 0.4 : 1 }}
                className="mt-1 whitespace-nowrap text-[8px] font-medium tracking-[0.16em] text-slate-400"
              >
                {city.label}
              </motion.div>
            )}
          </div>
        );
      })}
    </motion.div>
  );
}
