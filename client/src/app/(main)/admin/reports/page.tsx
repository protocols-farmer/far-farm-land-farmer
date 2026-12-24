// src/app/(main)/admin/reports/page.tsx
import ReportManagement from "@/components/layouts/pages/admin/reports/ReportManagement";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: reports",
};

export default function AdminReportsPage() {
  return <ReportManagement />;
}
