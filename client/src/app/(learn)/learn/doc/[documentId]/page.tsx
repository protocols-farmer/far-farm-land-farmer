// src/app/(learn)/learn/doc/[documentId]/page.tsx
import { Suspense } from "react";
import DocumentReader from "@/components/layouts/pages/learn/DocumentReader";

export default async function LearnDocumentPage({ params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await params;
  return (
    <Suspense>
      {/* A new document starts fresh (editing, open dialogs). */}
      <DocumentReader key={documentId} documentId={documentId} />
    </Suspense>
  );
}
