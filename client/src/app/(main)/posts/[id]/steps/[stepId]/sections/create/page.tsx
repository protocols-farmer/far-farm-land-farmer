// src/app/(main)/posts/[id]/steps/[stepId]/sections/create/page.tsx
import CreateSectionPage from "@/components/layouts/pages/guides/CreateSectionPage";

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
