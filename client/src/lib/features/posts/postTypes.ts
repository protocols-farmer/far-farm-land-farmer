// src/lib/features/posts/postTypes.ts
// Post enums shared by the screens. The post shapes themselves live in postQueries.ts
// (the real API's own).

export type PostCategory =
  | "PROJECT"
  | "BLOG"
  | "RESOURCE"
  | "ARTICLE"
  | "SHOWCASE"
  | "DISCUSSION"
  | "GUIDE";

export type SharePlatform =
  | "TWITTER"
  | "FACEBOOK"
  | "LINKEDIN"
  | "EMAIL"
  | "WHATSAPP"
  | "REDDIT"
  | "LINK_COPIED"
  | "INTERNAL_MESSAGE"
  | "OTHER";
