// src/app/(main)/admin/appeals/page.tsx
import AppealManagement from "@/components/layouts/pages/admin/appeals/AppealManagement";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: appeal management",
  description: "Review and process user account appeals.",
};

export default function AdminAppealsPage() {
  return <AppealManagement />;
}
