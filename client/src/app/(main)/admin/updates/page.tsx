// src/app/(main)/admin/updates/page.tsx
import ContentModeration from "@/components/layouts/pages/admin/content/ContentModeration";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: updates",
};

export default function AdminUpdatesPage() {
  return <ContentModeration kind="updates" />;
}
