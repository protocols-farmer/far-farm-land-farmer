// src/app/sitemap.ts
import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/utils/url";
import { API_URL } from "@/lib/api/client";
import type { PostListPage } from "@/lib/features/posts/postQueries";
import type { OpportunityListPage } from "@/lib/features/opportunities/opportunityQueries";
import type { UpdateListPage } from "@/lib/features/updates/updateQueries";

// Refreshed at most once an hour.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = [
    "",
    "/posts",
    ...["PROJECT", "GUIDE", "BLOG", "ARTICLE", "RESOURCE", "SHOWCASE", "DISCUSSION"].map(
      (c) => `/posts?category=${c}`,
    ),
    "/opportunities",
    "/updates",
    "/learn",
    "/about",
    "/contact",
    "/security",
    "/terms",
    "/privacy",
    "/aup",
  ].map((route) => ({
    url: `${SITE_URL}${route}`,
    changeFrequency: "daily" as const,
    priority: route === "" ? 1 : 0.8,
  }));

  // The newest public posts, opportunities, and updates. Without the API (build
  // machine offline, ...) the sitemap still lists the fixed pages.
  let latestPosts: PostListPage["posts"] = [];
  let latestOpportunities: OpportunityListPage["opportunities"] = [];
  let latestUpdates: UpdateListPage["updates"] = [];
  try {
    const [postsRes, oppsRes, updatesRes] = await Promise.all([
      fetch(`${API_URL}/posts?limit=50`, { next: { revalidate: 3600 } }),
      fetch(`${API_URL}/opportunities?limit=50`, { next: { revalidate: 3600 } }),
      fetch(`${API_URL}/updates?limit=30`, { next: { revalidate: 3600 } }),
    ]);
    if (postsRes.ok) latestPosts = ((await postsRes.json()) as PostListPage).posts;
    if (oppsRes.ok) latestOpportunities = ((await oppsRes.json()) as OpportunityListPage).opportunities;
    if (updatesRes.ok) latestUpdates = ((await updatesRes.json()) as UpdateListPage).updates;
  } catch (error) {
    console.error("[sitemap] could not reach the API", error);
  }
  const posts = latestPosts.map((p) => ({
    url: `${SITE_URL}/posts/${p.id}`,
    lastModified: p.updatedAt,
    changeFrequency: "weekly" as const,
    priority: 0.6,
  }));
  const opportunities = latestOpportunities.map((o) => ({
    url: `${SITE_URL}/opportunities/${o.id}`,
    lastModified: o.updatedAt,
    changeFrequency: "weekly" as const,
    priority: 0.6,
  }));
  const updates = latestUpdates.map((u) => ({
    url: `${SITE_URL}/updates/${u.id}`,
    lastModified: u.editedAt ?? u.publishedAt,
    changeFrequency: "monthly" as const,
    priority: 0.5,
  }));

  return [...pages, ...posts, ...opportunities, ...updates];
}
