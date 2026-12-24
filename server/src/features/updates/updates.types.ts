// src/features/updates/updates.types.ts
// Shared DATA for the updates feature (news about Far Farm Land itself): types and
// constants only, no logic. The same limits are CHECK constraints in
// migrations/20261217210000_create_app_updates.sql.
import type { UserRole } from "../auth/auth.types.ts";

// ===========================================================================
// Choices
// ===========================================================================
export const UPDATE_CATEGORIES = ["APP_UPDATE", "MARKETING", "COMMUNITY"] as const;
export type UpdateCategory = (typeof UPDATE_CATEGORIES)[number];

// ===========================================================================
// Who may do what (real role names, see auth.types.ts USER_ROLES)
// ===========================================================================
// Post updates, and edit / delete their OWN updates.
export const ROLES_THAT_POST_UPDATES: readonly UserRole[] = [
  "content_creator",
  "developer_admin",
  "developer_super_admin",
];
// Edit and delete ANYONE's update (including one whose author left).
export const ROLES_THAT_CAN_MANAGE_ANY_UPDATE: readonly UserRole[] = [
  "developer_admin",
  "developer_super_admin",
];

// ===========================================================================
// Limits
// ===========================================================================
export const UPDATE_TITLE_MIN_LENGTH = 5;
export const UPDATE_TITLE_MAX_LENGTH = 150;
// Markdown, as written.
export const UPDATE_CONTENT_MIN_LENGTH = 20;
export const UPDATE_CONTENT_MAX_LENGTH = 5000;
// Including the "v" in front.
export const UPDATE_VERSION_MAX_LENGTH = 20;

export const UPDATE_LIST_DEFAULT_PAGE_SIZE = 12;
export const UPDATE_LIST_MAX_PAGE_SIZE = 50;

// ===========================================================================
// Shapes sent to the client
// ===========================================================================

// null on an update means the author deleted their account (the client shows
// "Far Farm Land").
export type UpdateAuthor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

// What the logged-in viewer may do. null when logged out.
export type UpdateViewer = {
  canEdit: boolean;
  canDelete: boolean;
};

export type AppUpdate = {
  id: string;
  title: string;
  // Markdown.
  content: string;
  category: UpdateCategory;
  // e.g. "v1.2.0"; null = not about a version.
  version: string | null;
  publishedAt: string;
  // null = never changed after publishing.
  editedAt: string | null;
  author: UpdateAuthor | null;
  viewer: UpdateViewer | null;
};

export type UpdateListPage = {
  updates: AppUpdate[];
  // Pass back as ?cursor= for the next page; null = no more.
  nextCursor: string | null;
};

// The decoded cursor. It is only valid with the category filter it was made for.
export type UpdateListCursor = {
  category: UpdateCategory | null;
  publishedAt: string;
  id: string;
};

export type LatestVersion = {
  // null = no update names a version yet.
  version: string | null;
  // The update that announced it.
  updateId: string | null;
};

// ===========================================================================
// Inputs (already validated by updates.schema.ts)
// ===========================================================================
export type CreateUpdateInput = {
  title: string;
  content: string;
  category: UpdateCategory;
  version: string | null;
};

// version: null = remove the version.
// undefined = not sent (left as it is).
export type UpdateUpdateInput = {
  title: string | undefined;
  content: string | undefined;
  category: UpdateCategory | undefined;
  version: string | null | undefined;
};

// ===========================================================================
// Service results
// ===========================================================================
export type CreateUpdateResult =
  | { outcome: "created"; update: AppUpdate }
  | { outcome: "version_taken" };

export type UpdateUpdateResult =
  | { outcome: "updated"; update: AppUpdate }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "version_taken" };

export type DeleteUpdateResult =
  | { outcome: "deleted" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" };
