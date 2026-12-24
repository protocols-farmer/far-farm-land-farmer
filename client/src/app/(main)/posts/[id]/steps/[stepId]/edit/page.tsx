// src/app/(main)/posts/[id]/steps/[stepId]/edit/page.tsx
import EditStepPage from "@/components/layouts/pages/guides/EditStepPage";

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
