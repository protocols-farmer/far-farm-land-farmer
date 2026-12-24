// src/app/(main)/admin/log/page.tsx
import ModerationLog from "@/components/layouts/pages/admin/log/ModerationLog";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: moderation log",
  description: "Every moderation action, newest first.",
};

export default function AdminLogPage() {
  return <ModerationLog />;
}
