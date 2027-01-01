// src/app/(main)/posts/[id]/steps/create/page.tsx
import type { Metadata } from "next";
import CreateStepPage from "@/components/layouts/pages/guides/CreateStepPage";

export const metadata: Metadata = {
  title: "Add guide step",
  description: "Add a new step to your Far Farm Land guide.",
  robots: { index: false, follow: false },
};

async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <div>
      <CreateStepPage postId={id} />
    </div>
  );
}

export default Page;
