// src/app/(main)/admin/issues/[id]/page.tsx
import IssueDetails from "@/components/layouts/pages/admin/issues/IssueDetails";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: issue report",
};

export default async function AdminIssuePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <IssueDetails id={id} />;
}
