// src/app/(main)/admin/reports/[type]/[id]/page.tsx
import ReportDetails from "@/components/layouts/pages/admin/reports/ReportDetails";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: reports",
  description: "Every report about one post, comment, profile or opportunity, and the decision.",
};

export default async function AdminReportPage({
  params,
}: {
  params: Promise<{ type: string; id: string }>;
}) {
  const { type, id } = await params;
  return <ReportDetails type={type} id={id} />;
}
