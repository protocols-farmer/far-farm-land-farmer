// src/app/(main)/updates/[slug]/page.tsx
import type { Metadata } from "next";
import UpdateDetails from "@/components/layouts/pages/updates/UpdateDetails";
import { API_URL } from "@/lib/api/client";
import type { AppUpdate } from "@/lib/features/updates/updateQueries";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  try {
    const response = await fetch(`${API_URL}/updates/${encodeURIComponent(slug)}`, {
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      return {
        title: "Update details",
        description: "Official platform release notes and announcements on Far Farm Land.",
      };
    }
    const { update } = (await response.json()) as { update: AppUpdate };
    const title = update.version ? `${update.title} (${update.version})` : update.title;
    const plain = update.content.replace(/[#*_`>\[\]()]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    const description = plain || "Official release note on Far Farm Land.";
    return {
      title,
      description,
      openGraph: { title, description },
    };
  } catch {
    return {
      title: "Update details",
      description: "Official platform release notes and announcements on Far Farm Land.",
    };
  }
}

export default async function UpdateDetailsPage({ params }: Props) {
  const { slug } = await params;
  return (
    <div>
      <UpdateDetails updateId={slug} />
    </div>
  );
}
