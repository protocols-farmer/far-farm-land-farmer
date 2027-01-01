// src/app/(main)/aup/page.tsx
import type { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Acceptable use policy",
  description: "Community standards and what isn't allowed across Far Farm Land posts, chat, calls, and Learn.",
};

export default function AUPPage() {
  return (
    <LegalPage
      title="Acceptable use policy"
      description="Clear ground rules for keeping Far Farm Land welcoming, useful, and safe for everyone."
      lastUpdated="December 31, 2026"
      sections={[
        {
          title: "Treat people with respect",
          body: "Be decent. Harassment, hate speech, threats, doxxing (sharing someone's private personal information), impersonation, and targeted sabotage of another member's work or reputation are not allowed anywhere on the platform.",
        },
        {
          title: "Keep posts and opportunities honest",
          body: "Far Farm Land is built for real projects, human-written guides, honest discussions, and genuine opportunities. Do not post:",
          points: [
            "low-effort spam, automated SEO filler, or affiliate link farms;",
            "fake jobs, pay-to-apply schemes, or deceptive opportunities;",
            "plagiarized content or copyrighted material you don't have permission to share.",
          ],
        },
        {
          title: "Respect chat rooms, calls and classes",
          body: "In Chat and Learn Classes, do not:",
          points: [
            "flood rooms with spam, mention abuse, or unwanted calls;",
            "evade a room ban, class ban, or account suspension using alternate accounts;",
            "upload unlawful, abusive, or infringing files to shared shelves, class materials, or homework submissions;",
            "share private class join links, class materials, or teacher marking schemes without permission.",
          ],
        },
        {
          title: "Don't attack or abuse the site",
          body: "Do not attempt to break, overload, or misuse Far Farm Land:",
          points: [
            "no malware, malicious scripts, or exploit payloads disguised as images, documents, or homework code files;",
            "no automated scraping, DDoS attempts, credential stuffing, or brute-force attacks;",
            "no bypassing rate limits, private file controls, room permissions, or other users' privacy boundaries;",
            "no using stolen API keys or trying to abuse AI features to extract private data.",
          ],
        },
        {
          title: "Enforcement and appeals",
          body: "Breaking these rules can result in content removal, room or class sanctions, temporary suspension, or a permanent ban. If you believe a moderation action was a mistake, you can submit an appeal from the Appeals page. To report abuse or broken rules, use the in-app report buttons or the contact page.",
        },
      ]}
    />
  );
}
