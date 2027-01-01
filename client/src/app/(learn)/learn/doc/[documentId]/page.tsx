// src/app/(learn)/learn/doc/[documentId]/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import DocumentReader from "@/components/layouts/pages/learn/DocumentReader";

export const metadata: Metadata = {
  title: "Document reader",
  description: "Read study documents, edit notes, listen aloud, and ask your AI tutor on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function LearnDocumentPage({ params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await params;
  return (
    <Suspense>
      {/* A new document starts fresh (editing, open dialogs). */}
      <DocumentReader key={documentId} documentId={documentId} />
    </Suspense>
  );
}
