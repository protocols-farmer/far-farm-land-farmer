// src/app/(main)/security/page.tsx
import type { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Security",
  description: "How Far Farm Land protects your account, private study files, chat, and encrypted AI keys.",
};

export default function SecurityPage() {
  return (
    <LegalPage
      title="Security"
      description="How we protect your account, projects, private study files, chat, and API keys."
      lastUpdated="December 31, 2026"
      sections={[
        {
          title: "Passwords and sign-in protection",
          body: "Account security is enforced at every layer:",
          points: [
            "passwords are hashed with argon2id (never stored in plain text) and checked against known leaked passwords using k-anonymity (only the first 5 hash characters leave the server);",
            "you can also sign in with Google or GitHub using short-lived OAuth state verification;",
            "sessions use httpOnly cookies (__Host- / __Secure- in production) that page scripts cannot read, with rotating refresh tokens that automatically revoke the session if token reuse is detected;",
            "you can inspect active devices/sessions and log out everywhere at any time in Settings.",
          ],
        },
        {
          title: "Encrypted BYOK AI keys",
          body: "When you save a Google Gemini, Anthropic Claude, or OpenAI API key in Learn settings, it is encrypted at rest with AES-256-GCM bound to your account and provider, redacted from server error logs, and never returned in full to the browser (only the last 4 characters are displayed). Deleting a key removes it immediately.",
        },
        {
          title: "Private files and upload safety",
          body: "Learn library documents, teacher marking schemes, and student homework uploads are stored privately and streamed only through authenticated server endpoints after checking ownership or class membership:",
          points: [
            "every upload is checked for magic bytes, UTF-8 validity, NUL-byte rejection, and strict file-size bounds across client, server, and database layers;",
            "private file responses set Cache-Control: private, no-store and X-Content-Type-Options: nosniff, and source-code or non-PDF downloads are served as safe attachments so uploaded files never execute in the browser;",
            "rich text, Markdown, and comments are sanitized to prevent cross-site scripting (XSS).",
          ],
        },
        {
          title: "Transport, access control and abuse prevention",
          body: "All traffic is encrypted over HTTPS/TLS in production. Cookie-authenticated write requests enforce strict Origin/CORS checks, Redis rate limits protect logins, uploads, messages, and API endpoints (failing closed on security-critical auth routes), and removing or banning someone from a room or class revokes WebSocket and document access in real time.",
        },
        {
          title: "Backups and cleanup",
          body: "Database backups protect against data loss, and scheduled background jobs automatically clean up expired sessions, deleted accounts after the 30-day grace period, and trashed files from object storage.",
        },
        {
          title: "Reporting a security problem",
          body: "Found a vulnerability or security bug? Please report it privately through our contact page before disclosing it publicly so we can investigate and fix it promptly.",
        },
      ]}
    />
  );
}
