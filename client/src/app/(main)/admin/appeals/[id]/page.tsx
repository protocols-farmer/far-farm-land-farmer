// src/app/(main)/admin/appeals/[id]/page.tsx
import AppealDetails from "@/components/layouts/pages/admin/appeals/AppealDetails";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: review appeal",
  description: "Review a user's appeal against a ban or suspension.",
};

export default async function AdminAppealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AppealDetails id={id} />;
}
