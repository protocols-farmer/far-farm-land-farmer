// src/app/(main)/security/page.tsx
import { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Security",
  description: "How Far Farm Land keeps your projects safe.",
};

export default function SecurityPage() {
  return (
    <LegalPage
      title="Security"
      description="How we keep your projects safe."
      sections={[
        {
          title: "Infrastructure",
          body: "Data is encrypted at rest and sent over TLS 1.3. Access to servers is limited to the people who need it.",
        },
        {
          title: "Reporting a problem",
          body: "Found a security hole? Please tell us directly before making it public.",
        },
        {
          title: "Logging in",
          body: "You can log in with Google, GitHub or a password. We never store your password itself, only a secure hash of it.",
        },
        {
          title: "Backups",
          body: "Your data is backed up every day to storage in more than one region.",
        },
      ]}
    />
  );
}
