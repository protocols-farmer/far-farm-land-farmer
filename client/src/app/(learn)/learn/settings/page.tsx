// src/app/(learn)/learn/settings/page.tsx
import LearnSettings from "@/components/layouts/pages/learn/LearnSettings";

export const metadata = {
  title: "Learn settings",
  description: "Your AI keys and models for Learn.",
};

export default function LearnSettingsPage() {
  return <LearnSettings />;
}
