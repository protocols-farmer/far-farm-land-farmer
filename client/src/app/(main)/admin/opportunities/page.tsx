// src/app/(main)/admin/opportunities/page.tsx
import ContentModeration from "@/components/layouts/pages/admin/content/ContentModeration";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: opportunities",
};

export default function AdminOpportunitiesPage() {
  return <ContentModeration kind="opportunities" />;
}
