// src/app/(main)/admin/issues/page.tsx
import IssueManagement from "@/components/layouts/pages/admin/issues/IssueManagement";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: issue reports",
  description: "Bugs and security problems sent by members.",
};

export default function AdminIssuesPage() {
  return <IssueManagement />;
}
