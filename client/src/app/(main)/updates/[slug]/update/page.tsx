// src/app/updates/[id]/update/page.tsx
import EditUpdatePage from "@/components/layouts/pages/updates/EditUpdate";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Edit update",
  description: "Edit an official release note or announcement on Far Farm Land.",
  robots: { index: false, follow: false },
};

export default async function EditUpdate({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  return <EditUpdatePage updateId={slug} />;
}
