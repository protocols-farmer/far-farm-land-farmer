// src/app/(main)/posts/[id]/steps/[stepId]/edit/page.tsx
import type { Metadata } from "next";
import EditStepPage from "@/components/layouts/pages/guides/EditStepPage";

export const metadata: Metadata = {
  title: "Edit guide step",
  description: "Edit a step in your Far Farm Land guide.",
  robots: { index: false, follow: false },
};

async function Page({
  params,
}: {
  params: Promise<{ id: string; stepId: string }>;
}) {
  const { id, stepId } = await params;

  return (
    <div>
      <EditStepPage postId={id} stepId={stepId} />
    </div>
  );
}

export default Page;
