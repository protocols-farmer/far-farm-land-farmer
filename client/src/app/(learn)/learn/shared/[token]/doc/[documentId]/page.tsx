// src/app/(learn)/learn/shared/[token]/doc/[documentId]/page.tsx
import { SharedDocumentView } from "@/components/layouts/pages/learn/SharedView";

export default async function LearnSharedDocumentPage({
  params,
}: {
  params: Promise<{ token: string; documentId: string }>;
}) {
  const { token, documentId } = await params;
  return <SharedDocumentView key={documentId} token={token} documentId={documentId} />;
}
