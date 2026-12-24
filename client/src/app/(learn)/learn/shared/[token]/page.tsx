// src/app/(learn)/learn/shared/[token]/page.tsx
import { SharedLinkView } from "@/components/layouts/pages/learn/SharedView";

export default async function LearnSharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedLinkView token={token} />;
}
