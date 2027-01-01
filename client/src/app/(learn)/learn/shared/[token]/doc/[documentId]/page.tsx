// src/app/(learn)/learn/shared/[token]/doc/[documentId]/page.tsx
import type { Metadata } from "next";
import { SharedDocumentView } from "@/components/layouts/pages/learn/SharedView";

export const metadata: Metadata = {
  title: "Shared document",
  description: "Read-only shared study document on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function LearnSharedDocumentPage({
  params,
}: {
  params: Promise<{ token: string; documentId: string }>;
}) {
  const { token, documentId } = await params;
  return <SharedDocumentView key={documentId} token={token} documentId={documentId} />;
}
