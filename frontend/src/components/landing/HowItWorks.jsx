import React from "react";
import { motion } from "framer-motion";
import { STEPS } from "./constants";

export default function HowItWorks() {
  return (
    <section className="relative px-6 py-16 lg:px-10 lg:py-20">
      <div className="mx-auto max-w-5xl">
        <motion.h2
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.6 }}
          className="text-4xl font-semibold tracking-tight text-white sm:text-5xl"
        >
          From lost to found.
        </motion.h2>

        <div className="mt-16 divide-y divide-white/[0.06] border-t border-white/[0.06]">
          {STEPS.map((step, i) => (
            <motion.div
              key={step.n}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-80px" }}
              transition={{ duration: 0.55, delay: i * 0.1 }}
              className="group grid grid-cols-[auto_1fr] items-baseline gap-6 py-10 sm:grid-cols-[100px_1fr_1fr] sm:gap-10"
            >
              <span className="text-sm font-semibold tracking-widest text-violet-400">
                {step.n}
              </span>
              <h3 className="text-2xl font-semibold tracking-tight text-white transition-transform duration-500 group-hover:translate-x-1 sm:text-3xl">
                {step.title}
              </h3>
              <p className="col-span-2 text-sm leading-relaxed text-gray-500 sm:col-span-1 sm:text-base">
                {step.description}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
