// src/app/(main)/aup/page.tsx
import { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Acceptable use policy",
  description: "What's not allowed on Far Farm Land.",
};

export default function AUPPage() {
  return (
    <LegalPage
      title="Acceptable use policy"
      description="What's not allowed on Far Farm Land."
      sections={[
        {
          title: "Be decent",
          body: "Don't be a jerk. That means no harassment, no hate speech and no sabotaging someone else's work or reputation.",
        },
        {
          title: "Don't attack the site",
          body: "No automated scraping, no DDoS attempts and no hosting malware.",
        },
        {
          title: "No spam",
          body: "This is a place for projects and writing. Low-effort SEO spam and affiliate link farms get removed without notice.",
        },
      ]}
    />
  );
}
