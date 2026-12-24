// src/app/(main)/admin/users/[id]/page.tsx
import UserDetails from "@/components/layouts/pages/admin/users/UserDetails";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: user",
  description: "One account: activity, suspensions and bans, and actions.",
};

export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <UserDetails id={id} />;
}
