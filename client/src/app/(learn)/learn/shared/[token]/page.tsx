// src/app/(learn)/learn/shared/[token]/page.tsx
import type { Metadata } from "next";
import { SharedLinkView } from "@/components/layouts/pages/learn/SharedView";

export const metadata: Metadata = {
  title: "Shared shelf",
  description: "Read-only shared study shelf or document on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function LearnSharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedLinkView token={token} />;
}
