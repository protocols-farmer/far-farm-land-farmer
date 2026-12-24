// src/app/sitemap.ts
import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/utils/url";
import { API_URL } from "@/lib/api/client";
import type { PostListPage } from "@/lib/features/posts/postQueries";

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
    "/about",
    "/contact",
    "/terms",
    "/privacy",
    "/aup",
  ].map((route) => ({
    url: `${SITE_URL}${route}`,
    changeFrequency: "daily" as const,
    priority: route === "" ? 1 : 0.8,
  }));

  // The newest posts. Without the API (build machine offline, ...) the sitemap still
  // lists the fixed pages.
  let latest: PostListPage["posts"] = [];
  try {
    const response = await fetch(`${API_URL}/posts?limit=50`, { next: { revalidate: 3600 } });
    if (response.ok) latest = ((await response.json()) as PostListPage).posts;
    else console.error(`[sitemap] GET /posts answered ${response.status}`);
  } catch (error) {
    console.error("[sitemap] could not reach the API", error);
  }
  const posts = latest.map((p) => ({
    url: `${SITE_URL}/posts/${p.id}`,
    lastModified: p.updatedAt,
    changeFrequency: "weekly" as const,
    priority: 0.6,
  }));

  return [...pages, ...posts];
}
