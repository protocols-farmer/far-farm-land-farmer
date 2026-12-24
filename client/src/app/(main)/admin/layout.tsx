// src/app/(main)/admin/layout.tsx
import AdminShell from "@/components/layouts/pages/admin/layouts/AdminShell";

// Only admins get past AdminShell; the API checks every request again.
export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AdminShell>{children}</AdminShell>;
}
