// src/app/(app)/admin/users/page.tsx

import UserManagement from "@/components/layouts/pages/admin/users/UserManagement";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: user management",
};

export default function AdminUsersPage() {
  return <UserManagement />;
}
