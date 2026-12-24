//src/app/(main)/about/page.tsx
import type { Metadata } from "next";
import About from "@/components/layouts/pages/about/About";

export const metadata: Metadata = {
  title: "About",
  description: "What Far Farm Land is and who made it: Protocols Farmer.",
};

export default function AboutPage() {
  return (
    <div className="w-full">
      <About />
    </div>
  );
}
