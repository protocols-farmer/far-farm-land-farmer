// src/lib/features/comment/commentQueries.ts
//
// TanStack Query hooks for comments (server/src/features/comments). Each request loads
// one level of one thread, one page at a time: top-level comments of a post, or the
// direct replies of one comment. Shapes are the API's own
// (server/src/features/comments/comments.types.ts).
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import { setCachedCommentsCount } from "@/lib/features/posts/postQueries";

// ---------------------------------------------------------------- shapes

export const COMMENT_TEXT_MAX_LENGTH = 2000;
/** Replies to a comment at this depth become its siblings (same depth). */
export const COMMENT_MAX_DEPTH = 5;
export const COMMENT_MENTIONS_MAX_COUNT = 10;
export const COMMENT_PAGE_SIZE = 20;
export const REPLY_PAGE_SIZE = 5;

/** Same rule as the API: "@name" not glued to a word before it. */
export const MENTION_PATTERN = /(?<![a-zA-Z0-9._])@([a-zA-Z0-9._]{3,21})/g;

export type CommentSort = "newest" | "oldest" | "top";

export type CommentAuthor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type CommentMention = {
  /** The name as written, lowercased, without trailing dots. */
  mentionedAs: string;
  userId: string;
  /** The user's current username (they may have renamed since). */
  username: string;
};

/**
 * visible  a normal comment (author null = the author deleted their account)
 * deleted  placeholder kept because it has replies
 * hidden   its author is banned
 */
export type CommentState = "visible" | "deleted" | "hidden";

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
  /** null when logged out. */
  viewerLiked: boolean | null;
  editedAt: string | null;
  createdAt: string;
};

export type CommentPage = { comments: Comment[]; nextCursor: string | null };

// ---------------------------------------------------------------- keys

export const commentKeys = {
  post: (postId: string) => ["comments", postId] as const,
  topLevel: (postId: string, sort: CommentSort) => ["comments", postId, "top-level", sort] as const,
  replies: (postId: string, parentId: string) => ["comments", postId, "replies", parentId] as const,
};

// ---------------------------------------------------------------- reads

/** Top-level comments of a post, 20 at a time. */
export const useComments = (postId: string, sort: CommentSort) =>
  useInfiniteQuery({
    queryKey: commentKeys.topLevel(postId, sort),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ sort, limit: String(COMMENT_PAGE_SIZE) });
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<CommentPage>(
        `/posts/${encodeURIComponent(postId)}/comments?${params.toString()}`,
        { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: postId !== "",
  });

/** Direct replies of one comment, oldest first, 5 at a time. */
export const useReplies = (postId: string, parentId: string, enabled: boolean) =>
  useInfiniteQuery({
    queryKey: commentKeys.replies(postId, parentId),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(REPLY_PAGE_SIZE) });
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<CommentPage>(
        `/comments/${encodeURIComponent(parentId)}/replies?${params.toString()}`,
        { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && parentId !== "",
  });

// ---------------------------------------------------------------- cache helpers

type Pages = InfiniteData<CommentPage>;

/** Change (or drop, by returning null) one comment in every cached list of the post. */
const updateCachedComment = (
  queryClient: QueryClient,
  postId: string,
  commentId: string,
  change: (comment: Comment) => Comment | null,
) => {
  queryClient.setQueriesData<Pages>({ queryKey: commentKeys.post(postId) }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            comments: page.comments.flatMap((comment) => {
              if (comment.id !== commentId) return [comment];
              const changed = change(comment);
              return changed ? [changed] : [];
            }),
          })),
        }
      : data,
  );
};

const snapshotComments = (queryClient: QueryClient, postId: string) =>
  queryClient.getQueriesData<Pages>({ queryKey: commentKeys.post(postId) });

const restoreComments = (
  queryClient: QueryClient,
  snapshot: ReturnType<typeof snapshotComments>,
) => {
  for (const [key, data] of snapshot) queryClient.setQueryData(key, data);
};

// ---------------------------------------------------------------- writes

export const useCreateComment = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) =>
      apiRequest<{ comment: Comment }>(`/posts/${encodeURIComponent(postId)}/comments`, {
        method: "POST",
        json: { text },
      }).then((data) => data.comment),
    onSuccess: (comment) => {
      // Newest first: it belongs at the very top.
      queryClient.setQueryData<Pages>(commentKeys.topLevel(postId, "newest"), (data) => {
        if (!data || data.pages.length === 0) return data;
        const [first, ...rest] = data.pages;
        if (!first) return data;
        return { ...data, pages: [{ ...first, comments: [comment, ...first.comments] }, ...rest] };
      });
      // The other orders put it somewhere in the middle: ask again.
      queryClient.invalidateQueries({ queryKey: commentKeys.topLevel(postId, "oldest") });
      queryClient.invalidateQueries({ queryKey: commentKeys.topLevel(postId, "top") });
      setCachedCommentsCount(queryClient, postId, (count) => count + 1);
    },
  });
};

/**
 * Reply to a comment. Replying to a comment at the deepest level makes the reply its
 * sibling, so the reply's real parent is read from the API's answer.
 */
export const useReplyToComment = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, text }: { commentId: string; text: string }) =>
      apiRequest<{ comment: Comment }>(`/comments/${encodeURIComponent(commentId)}/replies`, {
        method: "POST",
        json: { text },
      }).then((data) => data.comment),
    onSuccess: (reply) => {
      const parentId = reply.parentId;
      if (parentId === null) return;
      // Replies are oldest first: add it at the end, but only when the end is loaded,
      // or it would show twice once the next page comes.
      queryClient.setQueryData<Pages>(commentKeys.replies(postId, parentId), (data) => {
        if (!data || data.pages.length === 0) return data;
        const last = data.pages[data.pages.length - 1];
        if (!last || last.nextCursor !== null) return data;
        return {
          ...data,
          pages: [
            ...data.pages.slice(0, -1),
            { ...last, comments: [...last.comments, reply] },
          ],
        };
      });
      updateCachedComment(queryClient, postId, parentId, (parent) => ({
        ...parent,
        repliesCount: parent.repliesCount + 1,
      }));
      setCachedCommentsCount(queryClient, postId, (count) => count + 1);
    },
  });
};

export const useUpdateComment = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, text }: { commentId: string; text: string }) =>
      apiRequest<{ comment: Comment }>(`/comments/${encodeURIComponent(commentId)}`, {
        method: "PATCH",
        json: { text },
      }).then((data) => data.comment),
    onSuccess: (comment) => {
      updateCachedComment(queryClient, postId, comment.id, () => comment);
    },
  });
};

export const useDeleteComment = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (comment: Comment) =>
      apiRequest<{ deleted: true; kept: boolean }>(`/comments/${encodeURIComponent(comment.id)}`, {
        method: "DELETE",
      }),
    onSuccess: (data, comment) => {
      if (data.kept) {
        // It has replies: it stays as a placeholder so the thread still reads.
        updateCachedComment(queryClient, postId, comment.id, (existing) => ({
          ...existing,
          state: "deleted",
          text: "",
          author: null,
          mentions: [],
          likesCount: 0,
          viewerLiked: existing.viewerLiked === null ? null : false,
        }));
      } else {
        updateCachedComment(queryClient, postId, comment.id, () => null);
        queryClient.removeQueries({ queryKey: commentKeys.replies(postId, comment.id) });
        if (comment.parentId !== null) {
          updateCachedComment(queryClient, postId, comment.parentId, (parent) => ({
            ...parent,
            repliesCount: Math.max(0, parent.repliesCount - 1),
          }));
          // An empty placeholder above it is removed by the API too: read the thread again.
          queryClient.invalidateQueries({ queryKey: commentKeys.post(postId) });
        }
      }
      if (comment.state === "visible") {
        setCachedCommentsCount(queryClient, postId, (count) => count - 1);
      }
    },
  });
};

/** Like (liked: true) or unlike (liked: false) a comment. */
export const useSetCommentLike = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, liked }: { commentId: string; liked: boolean }) =>
      apiRequest<{ liked: boolean; likesCount: number }>(
        `/comments/${encodeURIComponent(commentId)}/like`,
        { method: liked ? "PUT" : "DELETE" },
      ),
    onMutate: async ({ commentId, liked }) => {
      await queryClient.cancelQueries({ queryKey: commentKeys.post(postId) });
      const snapshot = snapshotComments(queryClient, postId);
      updateCachedComment(queryClient, postId, commentId, (comment) => {
        if ((comment.viewerLiked ?? false) === liked) return comment;
        return {
          ...comment,
          viewerLiked: liked,
          likesCount: Math.max(0, comment.likesCount + (liked ? 1 : -1)),
        };
      });
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context) restoreComments(queryClient, context.snapshot);
    },
    onSuccess: (data, { commentId }) => {
      updateCachedComment(queryClient, postId, commentId, (comment) => ({
        ...comment,
        viewerLiked: data.liked,
        likesCount: data.likesCount,
      }));
    },
  });
};
