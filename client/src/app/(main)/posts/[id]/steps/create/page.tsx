// src/app/(main)/posts/[id]/steps/create/page.tsx
import CreateStepPage from "@/components/layouts/pages/guides/CreateStepPage";

async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <div>
      <CreateStepPage postId={id} />
    </div>
  );
}

export default Page;
