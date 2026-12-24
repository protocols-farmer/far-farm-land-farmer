// src/features/comments/comments.types.ts
//
// Shared values and shapes of the comments feature (values and types only).

// ===========================================================================
// Limits
// ===========================================================================

export const COMMENT_TEXT_MAX_LENGTH = 2000;
// Depth 1 = a comment on the post. A reply to a comment at this depth is stored next
// to it (same parent, same depth) instead of one level deeper.
export const COMMENT_MAX_DEPTH = 5;
export const COMMENT_MENTIONS_MAX_COUNT = 10;

export const COMMENT_LIST_DEFAULT_PAGE_SIZE = 20;
export const COMMENT_REPLIES_DEFAULT_PAGE_SIZE = 5;
export const COMMENT_LIST_MAX_PAGE_SIZE = 50;

// "@username" in a comment. Usernames are 3-20 of a-z 0-9 . _ (see the users table);
// the @ must not follow a letter or digit, so "me@mail.com" is not a mention. A dot
// at the end ("thanks @john.") is not part of the name and is dropped in the code.
export const MENTION_PATTERN = /(?<![a-zA-Z0-9._])@([a-zA-Z0-9._]{3,21})/g;
export const USERNAME_PATTERN = /^[a-z0-9._]{3,20}$/;

export const COMMENT_SORTS = ["newest", "oldest", "top"] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];

// Roles that can delete anyone's comment (moderation). The post's author can also
// delete comments on their own post.
export const ROLES_THAT_CAN_DELETE_ANY_COMMENT = ["developer_admin", "developer_super_admin"] as const;

export const PG_FOREIGN_KEY_VIOLATION = "23503";

// ===========================================================================
// Shapes sent to the client
// ===========================================================================

export type CommentAuthor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

// "@john" in the text points at this user, now called `username`.
export type CommentMention = {
  mentionedAs: string;
  userId: string;
  username: string;
};

// visible  a normal comment (author null = the author deleted their account)
// deleted  "[deleted]" placeholder kept because it has replies (text "", author null)
// hidden   its author is banned (text "", author null)
// visible -> shown; deleted -> its author deleted it (kept for its replies);
// hidden -> its author is banned; removed -> a moderator removed it (kept 30 days so
// it can be put back). Only "visible" carries text, author and mentions.
export type CommentState = "visible" | "deleted" | "hidden" | "removed";

export type Comment = {
  id: string;
  postId: string;
  parentId: string | null;
  depth: number;
  state: CommentState;
  text: string;
  author: CommentAuthor | null;
  mentions: CommentMention[];
  likesCount: number;
  repliesCount: number;
  // null when logged out.
  viewerLiked: boolean | null;
  editedAt: string | null;
  createdAt: string;
};

export type CommentPage = {
  comments: Comment[];
  nextCursor: string | null;
};

// Decoded page cursor (base64url JSON).
export type CommentListCursor = {
  sort: CommentSort;
  createdAt: string;
  likesCount: number;
  id: string;
};

// ===========================================================================
// Service results
// ===========================================================================

export type ListCommentsResult =
  | { outcome: "found"; page: CommentPage }
  | { outcome: "post_not_found" };

export type ListRepliesResult =
  | { outcome: "found"; page: CommentPage }
  | { outcome: "comment_not_found" };

export type CreateCommentResult =
  | { outcome: "created"; comment: Comment }
  | { outcome: "post_not_found" }
  | { outcome: "author_not_found" }
  | { outcome: "too_many_mentions" };

export type ReplyResult =
  | { outcome: "created"; comment: Comment }
  | { outcome: "comment_not_found" }
  | { outcome: "author_not_found" }
  | { outcome: "too_many_mentions" };

export type UpdateCommentResult =
  | { outcome: "updated"; comment: Comment }
  | { outcome: "comment_not_found" }
  | { outcome: "forbidden" }
  | { outcome: "too_many_mentions" };

export type DeleteCommentResult =
  | { outcome: "deleted"; kept: boolean }
  | { outcome: "comment_not_found" }
  | { outcome: "forbidden" };

export type CommentLikeResult =
  | { outcome: "done"; liked: boolean; likesCount: number }
  | { outcome: "comment_not_found" };
