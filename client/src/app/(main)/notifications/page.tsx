// src/app/(main)/notifications/page.tsx
import type { Metadata } from "next";
import Notifications from "@/components/layouts/pages/notifications/Notifications";

export const metadata: Metadata = {
  title: "Notifications",
  description: "What happened to your posts, comments and account.",
};

export default function NotificationsPage() {
  return <Notifications />;
}
