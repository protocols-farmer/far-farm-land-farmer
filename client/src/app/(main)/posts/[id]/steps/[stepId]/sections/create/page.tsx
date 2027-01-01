// src/app/(main)/posts/[id]/steps/[stepId]/sections/create/page.tsx
import type { Metadata } from "next";
import CreateSectionPage from "@/components/layouts/pages/guides/CreateSectionPage";

export const metadata: Metadata = {
  title: "Add guide section",
  description: "Add a new section to your Far Farm Land guide step.",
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
      <CreateSectionPage postId={id} stepId={stepId} />
    </div>
  );
}

export default Page;
