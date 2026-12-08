import React from "react";
import { motion } from "framer-motion";

const LINES = [
  { text: "Some things are replaceable.", tone: "text-gray-600" },
  { text: "Some aren't.", tone: "text-gray-300" },
  { text: "Let's bring them home.", tone: "text-white" },
];

export default function EmotionalSection() {
  return (
    <section className="relative flex min-h-[32vh] items-center justify-center px-6 py-16 lg:px-10">
      <div className="mx-auto max-w-2xl text-center">
        {LINES.map((line, i) => (
          <motion.p
            key={line.text}
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-100px" }}
            transition={{ duration: 0.7, delay: i * 0.25, ease: [0.16, 1, 0.3, 1] }}
            className={`text-3xl font-medium tracking-tight sm:text-4xl ${line.tone}`}
          >
            {line.text}
          </motion.p>
        ))}
      </div>
    </section>
  );
}
