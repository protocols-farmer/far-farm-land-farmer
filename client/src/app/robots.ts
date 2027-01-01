// src/app/robots.ts
import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/utils/url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin/",
          "/settings",
          "/notifications",
          "/liked",
          "/saved",
          "/appeals",
          "/unsubscribe",
          "/posts/create",
          "/posts/my",
          "/opportunities/create",
          "/updates/create",
          "/chat/",
          "/learn/doc/",
          "/learn/shared/",
          "/learn/classes/",
          "/learn/ai",
          "/learn/settings",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
