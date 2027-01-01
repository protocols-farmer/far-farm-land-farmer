// src/app/(main)/posts/[id]/steps/[stepId]/sections/[sectionId]/edit/page.tsx
import type { Metadata } from "next";
import EditSectionPage from "@/components/layouts/pages/guides/EditSectionPage";

export const metadata: Metadata = {
  title: "Edit guide section",
  description: "Edit a section in your Far Farm Land guide step.",
  robots: { index: false, follow: false },
};

async function Page({
  params,
}: {
  params: Promise<{ id: string; stepId: string; sectionId: string }>;
}) {
  const { id, stepId, sectionId } = await params;

  return (
    <div>
      <EditSectionPage postId={id} stepId={stepId} sectionId={sectionId} />
    </div>
  );
}

export default Page;
