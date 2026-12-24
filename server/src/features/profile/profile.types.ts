// src/features/profile/profile.types.ts
//
// Shared data of the profile feature: image limits and the public profile shape.
import type { UserRole } from "../auth/auth.types.ts";

// What anyone (even logged out) sees at GET /profile/u/:username. No email, no
// settings, nothing private.
export type PublicUserProfile = {
  // Not secret: other features (posts, follows) link to a user by id.
  id: string;
  username: string;
  displayName: string;
  bio: string | null;
  title: string | null;
  location: string | null;
  githubUrl: string | null;
  xUrl: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  role: UserRole;
  // People who follow this user / people this user follows (banned accounts excluded).
  followersCount: number;
  followingCount: number;
  // Published, non-removed posts authored by this user.
  postsCount: number;
  createdAt: string;
};

// Uploads arrive as the raw request body (Content-Type: image/jpeg|png|webp), no
// multipart. The limit is checked by express.raw before our code runs (413 if bigger).
export const ALLOWED_IMAGE_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type AllowedImageContentType = (typeof ALLOWED_IMAGE_CONTENT_TYPES)[number];

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const BANNER_MAX_BYTES = 8 * 1024 * 1024;

// Cloudinary resizes the image ON UPLOAD (incoming transformation), so we store a
// small re-encoded file: no giant originals, and the re-encode drops EXIF data
// such as GPS location from phone photos.
export const AVATAR_WIDTH = 400;
export const AVATAR_HEIGHT = 400;
export const BANNER_WIDTH = 1500;
export const BANNER_HEIGHT = 500;

// Inside CLOUDINARY_FOLDER:  far-farm-land/profile/avatars/<userId>
//                             far-farm-land/profile/banners/<userId>
// (post images will get their own far-farm-land/posts/... later). The public_id is
// the user's id, so a new upload overwrites the old file instead of leaving it behind.
export const AVATAR_SUBFOLDER = "profile/avatars";
export const BANNER_SUBFOLDER = "profile/banners";
