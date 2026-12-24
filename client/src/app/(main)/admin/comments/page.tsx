// src/app/(main)/admin/comments/page.tsx
import ContentModeration from "@/components/layouts/pages/admin/content/ContentModeration";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: comments",
};

export default function AdminCommentsPage() {
  return <ContentModeration kind="comments" />;
}
