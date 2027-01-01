// src/app/(learn)/learn/classes/join/[token]/page.tsx
import type { Metadata } from "next";
import ClassJoinView from "@/components/layouts/pages/learn/ClassJoinView";

export const metadata: Metadata = {
  title: "Join class",
  description: "Preview and join a Far Farm Land study class via invite link.",
  robots: { index: false, follow: false },
};

export default async function LearnClassJoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ClassJoinView key={token} token={token} />;
}
