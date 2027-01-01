// src/app/(learn)/learn/settings/page.tsx
import type { Metadata } from "next";
import LearnSettings from "@/components/layouts/pages/learn/LearnSettings";

export const metadata: Metadata = {
  title: "Learn settings",
  description: "Manage your Gemini, Claude, and OpenAI keys, models, and audio voices for Learn on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default function LearnSettingsPage() {
  return <LearnSettings />;
}
