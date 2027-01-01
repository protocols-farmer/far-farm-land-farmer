// src/lib/utils/url.ts
import type { PostCategory } from "@/lib/features/posts/postTypes";

const rawSiteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");

export const SITE_URL =
  rawSiteUrl.startsWith("http://") || rawSiteUrl.startsWith("https://")
    ? rawSiteUrl
    : "https://far-farm-land.vercel.app";

export const getPostHref = (postId: string) => `/posts/${postId}`;

export const getCategoryHref = (category: PostCategory) =>
  `/posts?category=${category}`;

export const getTagHref = (tag: string) => `/posts?tags=${encodeURIComponent(tag)}`;

/** Absolute URL for sharing; falls back to SITE_URL during SSR. */
export const getAbsoluteUrl = (path: string) =>
  `${typeof window !== "undefined" ? window.location.origin : SITE_URL}${path}`;
