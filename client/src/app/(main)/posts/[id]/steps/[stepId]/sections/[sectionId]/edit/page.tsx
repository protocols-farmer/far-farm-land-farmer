// src/app/(main)/posts/[id]/steps/[stepId]/sections/[sectionId]/edit/page.tsx
import EditSectionPage from "@/components/layouts/pages/guides/EditSectionPage";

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
