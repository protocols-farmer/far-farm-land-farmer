// src/app/robots.ts
import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/utils/url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin/", "/settings", "/security", "/notifications", "/posts/create", "/posts/my"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
