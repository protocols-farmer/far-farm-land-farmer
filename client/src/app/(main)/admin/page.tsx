// src/app/(main)/admin/page.tsx
import type { Metadata } from "next";
import AdminDashboard from "@/components/layouts/pages/admin/AdminDashboard";

export const metadata: Metadata = {
  title: "Admin dashboard",
  description: "Moderation overview and site management for Far Farm Land staff.",
};

export default function AdminDashboardPage() {
  return <AdminDashboard />;
}
