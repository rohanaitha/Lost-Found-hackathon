import React from "react";
import LandingNavbar from "./landing/LandingNavbar";
import HeroExperience from "./landing/HeroExperience";
import LostFoundNetwork from "./landing/LostFoundNetwork";
import JourneySection from "./landing/JourneySection";
import HowItWorks from "./landing/HowItWorks";
import ProductPreview from "./landing/ProductPreview";
import EmotionalSection from "./landing/EmotionalSection";
import FinalCTA from "./landing/FinalCTA";
import Footer from "./landing/Footer";

export default function LandingPage() {
  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#08080b] text-white">
      {/* subtle film-grain texture for a cinematic, non-flat surface */}
      <div
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.03] mix-blend-overlay"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
          backgroundSize: "3px 3px",
        }}
      />

      <div className="relative z-10">
        <LandingNavbar />
        <HeroExperience />
        <LostFoundNetwork />
        <JourneySection />
        <HowItWorks />
        <ProductPreview />
        <EmotionalSection />
        <FinalCTA />
        <Footer />
      </div>
    </div>
  );
}
