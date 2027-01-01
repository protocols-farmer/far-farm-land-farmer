// src/app/(main)/profile/[slug]/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";

import ProfileBackLink from "@/components/layouts/pages/profile/ProfileBackLink";
import UserProfile from "@/components/layouts/pages/profile/UserProfile";
import { API_URL } from "@/lib/api/client";
import type { PublicUserProfile } from "@/lib/features/profile/profileQueries";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  try {
    const response = await fetch(`${API_URL}/profile/u/${encodeURIComponent(slug)}`, {
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      return {
        title: `@${slug}`,
        description: `Member profile for @${slug} on Far Farm Land.`,
      };
    }
    const { profile } = (await response.json()) as { profile: PublicUserProfile };
    const title = `${profile.displayName} (@${profile.username})`;
    const description =
      profile.bio?.trim().slice(0, 160) ||
      profile.title?.trim().slice(0, 160) ||
      `Projects, guides, and posts by ${profile.displayName} (@${profile.username}) on Far Farm Land.`;
    return {
      title,
      description,
      openGraph: {
        title,
        description,
        images: profile.avatarUrl ? [{ url: profile.avatarUrl }] : [],
      },
    };
  } catch {
    return {
      title: `@${slug}`,
      description: `Member profile for @${slug} on Far Farm Land.`,
    };
  }
}

function page() {
  return (
    <div>
      {/* Above the profile, so it shows while loading and for a missing user too. */}
      <Suspense fallback={null}>
        <div className="mx-auto max-w-6xl px-4 pt-6 empty:hidden">
          <ProfileBackLink />
        </div>
      </Suspense>
      <Suspense fallback={null}>
        <UserProfile />
      </Suspense>
    </div>
  );
}
export default page;
