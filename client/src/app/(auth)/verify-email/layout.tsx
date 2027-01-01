// src/app/(auth)/verify-email/layout.tsx
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Verify email",
  description: "Confirm your email address to unlock publishing, chat, and classes on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default function VerifyEmailLayout({ children }: { children: React.ReactNode }) {
  return children;
}
