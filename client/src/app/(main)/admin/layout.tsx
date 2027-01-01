// src/app/(main)/admin/layout.tsx
import type { Metadata } from "next";
import AdminShell from "@/components/layouts/pages/admin/layouts/AdminShell";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Only admins get past AdminShell; the API checks every request again.
export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AdminShell>{children}</AdminShell>;
}
