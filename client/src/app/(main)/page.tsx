//src/app/(main)/page.tsx
import HeroSection from "@/components/layouts/pages/home/HeroSection";
import RulesNotice from "@/components/layouts/pages/home/RulesNotice";
import ScientistsLobby from "@/components/layouts/pages/home/ScientistsLobby";
import TopOfTheWeek from "@/components/layouts/pages/home/TopOfTheWeek";
import { homeFontVariables } from "@/components/layouts/pages/home/fonts";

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
