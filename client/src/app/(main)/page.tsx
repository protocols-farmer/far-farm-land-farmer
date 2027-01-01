//src/app/(main)/page.tsx
import type { Metadata } from "next";
import HeroSection from "@/components/layouts/pages/home/HeroSection";
import RulesNotice from "@/components/layouts/pages/home/RulesNotice";
import ScientistsLobby from "@/components/layouts/pages/home/ScientistsLobby";
import TopOfTheWeek from "@/components/layouts/pages/home/TopOfTheWeek";
import { homeFontVariables } from "@/components/layouts/pages/home/fonts";

export const metadata: Metadata = {
  title: {
    absolute: "Far Farm Land",
  },
  description:
    "Share project journeys, step-by-step guides, articles, and discussions, discover opportunities, and study together in classes and personal libraries.",
};

export default function HomePage() {
  return (
    <div className={`${homeFontVariables} w-full`}>
      <HeroSection notice={<RulesNotice />} />
      <div className="mt-10 md:mt-24">
        <ScientistsLobby />
      </div>
      <div className="mx-auto max-w-6xl py-12 md:py-24">
        <TopOfTheWeek />
      </div>
    </div>
  );
}
