// src/app/updates/[slug]/page.tsx

import UpdateDetails from "@/components/layouts/pages/updates/UpdateDetails";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Update details",
};

export default async function UpdateDetailsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <div>
      <UpdateDetails updateId={slug} />
    </div>
  );
}
