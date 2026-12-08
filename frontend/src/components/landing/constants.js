import {
  Smartphone,
  Wallet,
  KeyRound,
  IdCard,
  Backpack,
  Headphones,
} from "lucide-react";

export const JOURNEY_STAGES = [
  {
    key: "LOST",
    accent: "rose",
    glow: "rgba(244,63,94,0.16)",
    dot: "bg-rose-400",
    text: "text-rose-300",
    line: "Something goes missing.",
  },
  {
    key: "FOUND",
    accent: "emerald",
    glow: "rgba(52,211,153,0.16)",
    dot: "bg-emerald-400",
    text: "text-emerald-300",
    line: "Someone picks it up.",
  },
  {
    key: "MATCHED",
    accent: "violet",
    glow: "rgba(139,92,246,0.2)",
    dot: "bg-violet-400",
    text: "text-violet-300",
    line: "The network connects the dots.",
  },
  {
    key: "RETURNED",
    accent: "cyan",
    glow: "rgba(45,212,191,0.18)",
    dot: "bg-cyan-300",
    text: "text-cyan-200",
    line: "It finds its way home.",
  },
];

export const STEPS = [
  {
    n: "01",
    title: "Report",
    description:
      "Tell the community what you lost or found — the item, where, and when.",
  },
  {
    n: "02",
    title: "Discover",
    description:
      "Browse reported items nearby and spot the ones that look like yours.",
  },
  {
    n: "03",
    title: "Reunite",
    description:
      "Connect directly with the finder and get it back where it belongs.",
  },
];

export const ECOSYSTEM_ITEMS = [
  {
    icon: Smartphone,
    label: "iPhone 15",
    meta: "Electronics",
    top: "8%",
    left: "10%",
    depth: 1,
    delay: 0,
  },
  {
    icon: Wallet,
    label: "Leather Wallet",
    meta: "Accessories",
    top: "58%",
    left: "4%",
    depth: 0.7,
    delay: 0.5,
  },
  {
    icon: KeyRound,
    label: "Car Keys",
    meta: "Keys",
    top: "14%",
    left: "80%",
    depth: 0.9,
    delay: 1,
  },
  {
    icon: IdCard,
    label: "ID Card",
    meta: "Documents",
    top: "66%",
    left: "74%",
    depth: 0.6,
    delay: 1.5,
  },
  {
    icon: Backpack,
    label: "Backpack",
    meta: "Bags",
    top: "36%",
    left: "44%",
    depth: 1,
    delay: 0.25,
  },
  {
    icon: Headphones,
    label: "Earbuds",
    meta: "Electronics",
    top: "82%",
    left: "32%",
    depth: 0.8,
    delay: 1.9,
  },
];

export const PRODUCT_CATEGORIES = [
  { name: "Electronics", count: 3 },
  { name: "Documents", count: 2 },
  { name: "Keys", count: 1 },
  { name: "Accessories", count: 2 },
];
