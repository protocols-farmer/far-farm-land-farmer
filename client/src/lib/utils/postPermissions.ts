// src/lib/utils/postPermissions.ts
//
// Who may change what, the same rules the API checks (server/src/features/posts and
// server/src/features/comments). The API has the last word: these only decide which
// buttons to show.
import type { User, UserRole } from "@/lib/features/auth/authTypes";

type Viewer = Pick<User, "id" | "role"> | null | undefined;
type HasAuthor = { author: { id: string } | null };

const ROLES_THAT_CAN_EDIT_ANY_POST: UserRole[] = ["developer_super_admin"];
const MODERATOR_ROLES: UserRole[] = ["developer_admin", "developer_super_admin"];

export const isModerator = (viewer: Viewer) => !!viewer && MODERATOR_ROLES.includes(viewer.role);

export const isPostAuthor = (viewer: Viewer, post: HasAuthor) =>
  !!viewer && post.author !== null && viewer.id === post.author.id;

export const canEditPost = (viewer: Viewer, post: HasAuthor) =>
  isPostAuthor(viewer, post) || (!!viewer && ROLES_THAT_CAN_EDIT_ANY_POST.includes(viewer.role));

export const canDeletePost = (viewer: Viewer, post: HasAuthor) =>
  isPostAuthor(viewer, post) || isModerator(viewer);

/** Steps, sections and journey entries: only the post's author. */
export const canManagePostParts = (viewer: Viewer, post: HasAuthor) => isPostAuthor(viewer, post);

/** Editing a comment: its writer only. */
export const canEditComment = (viewer: Viewer, comment: HasAuthor) =>
  !!viewer && comment.author !== null && viewer.id === comment.author.id;

/** Deleting a comment: its writer, the post's author, or a moderator. */
export const canDeleteComment = (viewer: Viewer, comment: HasAuthor, postAuthorId: string | null) =>
  canEditComment(viewer, comment) ||
  (!!viewer && postAuthorId !== null && viewer.id === postAuthorId) ||
  isModerator(viewer);
