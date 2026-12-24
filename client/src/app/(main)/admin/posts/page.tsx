// src/app/(main)/admin/posts/page.tsx
import ContentModeration from "@/components/layouts/pages/admin/content/ContentModeration";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: posts",
};

export default function AdminPostsPage() {
  return <ContentModeration kind="posts" />;
}
