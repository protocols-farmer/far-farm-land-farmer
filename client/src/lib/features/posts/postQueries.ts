// src/lib/features/posts/postQueries.ts
//
// TanStack Query hooks for /posts (server/src/features/posts). Likes and saves update
// the screen at once (optimistic) and roll back if the API refuses. Shapes below are
// the API's own (server/src/features/posts/posts.types.ts): keep them in step.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { apiRequest } from "@/lib/api/client";
import type { PostCategory, SharePlatform } from "./postTypes";

export type { PostCategory, SharePlatform } from "./postTypes";

// ---------------------------------------------------------------- shapes

export const POST_CATEGORIES: PostCategory[] = [
  "PROJECT",
  "BLOG",
  "RESOURCE",
  "ARTICLE",
  "SHOWCASE",
  "DISCUSSION",
  "GUIDE",
];

/** relevance = "Best match": the API only accepts it with a search. */
export type PostSort =
  | "relevance"
  | "newest"
  | "oldest"
  | "most-liked"
  | "most-discussed"
  | "title-asc"
  | "title-desc";

/** any = posts with at least one of the chosen tags; all = posts with every one. */
export type TagMode = "any" | "all";
/**
 * all = every published post; liked / saved = only the logged-in user's liked or saved
 * posts; drafts = only the logged-in user's own drafts.
 */
export type PostScope = "all" | "liked" | "saved" | "drafts";

/** draft = only its author can see it; published = public. Publishing is one-way. */
export type PostStatus = "draft" | "published";

/** null on a post means the author deleted their account. */
export type PostAuthor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type PostImage = {
  id: string;
  url: string;
  width: number;
  height: number;
  /** 0 = cover image. */
  position: number;
};

export type PostCounts = {
  likes: number;
  saves: number;
  shares: number;
  views: number;
  comments: number;
};

/** What the logged-in viewer did with the post. null when logged out. */
export type PostViewerState = { liked: boolean; saved: boolean };

/** A post in a list: everything but the content. */
export type PostSummary = {
  id: string;
  category: PostCategory;
  title: string;
  description: string;
  externalLink: string | null;
  githubLink: string | null;
  author: PostAuthor | null;
  tags: string[];
  images: PostImage[];
  counts: PostCounts;
  viewer: PostViewerState | null;
  status: PostStatus;
  /** null while it is a draft. The date to show as "published". */
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** The date a post went public, or (for a draft) when it was started. */
export const getPostDate = (post: Pick<PostSummary, "publishedAt" | "createdAt">): string =>
  post.publishedAt ?? post.createdAt;

/** One post with its content (HTML, already sanitized by the API). */
export type Post = PostSummary & { content: string };

/** How many posts match, counted up to 1,000 (isCapped = "1,000+"). */
export type PostListTotal = { count: number; isCapped: boolean };

export type PostListPage = {
  posts: PostSummary[];
  nextCursor: string | null;
  /** Only on the first page; null on the pages after it. */
  total: PostListTotal | null;
};

export type TagCount = { name: string; postsCount: number };

export type PostListFilters = {
  scope: PostScope;
  category: PostCategory | null;
  authorId: string | null;
  q: string;
  tags: string[];
  tagMode: TagMode;
  sort: PostSort;
};

export type TagListFilters = {
  scope: PostScope;
  category: PostCategory | null;
  authorId: string | null;
};

export const POST_LIST_PAGE_SIZE = 12;
export const POST_IMAGES_MAX_COUNT = 5;

// ---------------------------------------------------------------- keys

export const postKeys = {
  all: ["posts"] as const,
  lists: ["posts", "list"] as const,
  list: (filters: PostListFilters) => ["posts", "list", filters] as const,
  tagLists: ["posts", "tags"] as const,
  tags: (filters: TagListFilters) => ["posts", "tags", filters] as const,
  detail: (postId: string) => ["posts", "detail", postId] as const,
  topWeek: ["posts", "top-week"] as const,
};

/**
 * The home page's "Top of the week" (GET /posts/top-week): up to 5 posts ranked by
 * what other members did with them in the last 7 days (like 1 point, save 2,
 * comment 3). No filler: a quiet week has fewer, an empty week none. The same for
 * everyone, so there is no viewer state; the API keeps it 5 minutes.
 */
export type TopWeekPost = Omit<PostSummary, "viewer"> & {
  week: { likes: number; saves: number; comments: number; points: number };
};
export type TopWeek = { posts: TopWeekPost[]; since: string; until: string };

export const useTopOfTheWeek = () =>
  useQuery({
    queryKey: postKeys.topWeek,
    queryFn: ({ signal }) => apiRequest<TopWeek>("/posts/top-week", { signal }),
    staleTime: 5 * 60_000,
  });

const postPath = (postId: string) => `/posts/${encodeURIComponent(postId)}`;

// ---------------------------------------------------------------- reads

/** A page of posts, 12 at a time, for the feed, search, liked, saved and profiles. */
export const usePostList = (filters: PostListFilters, enabled = true) =>
  useInfiniteQuery({
    queryKey: postKeys.list(filters),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (filters.scope !== "all") params.set("scope", filters.scope);
      if (filters.category) params.set("category", filters.category);
      if (filters.authorId) params.set("authorId", filters.authorId);
      if (filters.q.trim() !== "") params.set("q", filters.q.trim());
      if (filters.tags.length > 0) params.set("tags", filters.tags.join(","));
      if (filters.tags.length > 1 && filters.tagMode !== "any")
        params.set("tagMode", filters.tagMode);
      if (filters.sort !== "newest") params.set("sort", filters.sort);
      params.set("limit", String(POST_LIST_PAGE_SIZE));
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiRequest<PostListPage>(`/posts?${params.toString()}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled,
  });

/** The most used tags among the posts a list can show. */
export const usePostTags = (filters: TagListFilters, enabled = true) =>
  useQuery({
    queryKey: postKeys.tags(filters),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (filters.scope !== "all") params.set("scope", filters.scope);
      if (filters.category) params.set("category", filters.category);
      if (filters.authorId) params.set("authorId", filters.authorId);
      const query = params.toString();
      return apiRequest<{ tags: TagCount[] }>(`/posts/tags${query ? `?${query}` : ""}`, {
        signal,
      }).then((data) => data.tags);
    },
    enabled,
  });

/** One post with its content. */
export const usePost = (postId: string) =>
  useQuery({
    queryKey: postKeys.detail(postId),
    queryFn: ({ signal }) =>
      apiRequest<{ post: Post }>(postPath(postId), { signal }).then((data) => data.post),
    enabled: postId !== "",
  });

/**
 * Counts one view when a post page opens. The API counts the same viewer once every
 * few hours, so a reload does no harm; the ref stops React's double effects in dev.
 */
export const useRecordPostView = (postId: string, enabled: boolean) => {
  const recorded = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || postId === "" || recorded.current === postId) return;
    recorded.current = postId;
    apiRequest<null>(`${postPath(postId)}/views`, { method: "POST" }).catch((error) => {
      // A lost view is not worth bothering the reader about.
      console.error(`[posts] could not record a view of ${postId}`, error);
    });
  }, [postId, enabled]);
};

// ---------------------------------------------------------------- cache helpers

/** Change one post wherever it is cached: its detail page and every list. */
const updateCachedPost = (
  queryClient: QueryClient,
  postId: string,
  change: (post: PostSummary) => PostSummary,
) => {
  queryClient.setQueryData<Post>(postKeys.detail(postId), (post) =>
    post ? { ...post, ...change(post) } : post,
  );
  queryClient.setQueriesData<InfiniteData<PostListPage>>({ queryKey: postKeys.lists }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            posts: page.posts.map((post) => (post.id === postId ? change(post) : post)),
          })),
        }
      : data,
  );
};

type CachedPostSnapshot = {
  detail: Post | undefined;
  lists: [readonly unknown[], InfiniteData<PostListPage> | undefined][];
};

const snapshotPost = (queryClient: QueryClient, postId: string): CachedPostSnapshot => ({
  detail: queryClient.getQueryData<Post>(postKeys.detail(postId)),
  lists: queryClient.getQueriesData<InfiniteData<PostListPage>>({ queryKey: postKeys.lists }),
});

const restorePost = (queryClient: QueryClient, postId: string, snapshot: CachedPostSnapshot) => {
  queryClient.setQueryData(postKeys.detail(postId), snapshot.detail);
  for (const [key, data] of snapshot.lists) queryClient.setQueryData(key, data);
};

/** The liked / saved lists (and their tags) of the logged-in user change with a like or save. */
const invalidateScopedLists = (queryClient: QueryClient, scope: "liked" | "saved") => {
  queryClient.invalidateQueries({
    predicate: (query) => {
      const [root, kind, filters] = query.queryKey;
      if (root !== "posts" || (kind !== "list" && kind !== "tags")) return false;
      return (filters as { scope?: PostScope } | undefined)?.scope === scope;
    },
  });
};

// ---------------------------------------------------------------- writes

/** Text fields of a new post. Images are separate Files (1 to 5, the first is the cover). */
export type PostFields = {
  category: PostCategory;
  title: string;
  description: string;
  content: string;
  tags: string[];
  externalLink: string;
  githubLink: string;
};

export const useCreatePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      fields,
      images,
      status,
    }: {
      fields: PostFields;
      images: File[];
      /** draft = save privately; published = public right away. */
      status: PostStatus;
    }) => {
      const formData = new FormData();
      formData.append("status", status);
      formData.append("category", fields.category);
      formData.append("title", fields.title);
      formData.append("description", fields.description);
      formData.append("content", fields.content);
      formData.append("tags", JSON.stringify(fields.tags));
      if (fields.externalLink.trim() !== "") formData.append("externalLink", fields.externalLink.trim());
      if (fields.githubLink.trim() !== "") formData.append("githubLink", fields.githubLink.trim());
      for (const image of images) formData.append("images", image);
      return apiRequest<{ post: Post }>("/posts", { method: "POST", formData }).then(
        (data) => data.post,
      );
    },
    onSuccess: (post) => {
      queryClient.setQueryData(postKeys.detail(post.id), post);
      queryClient.invalidateQueries({ queryKey: postKeys.lists });
      queryClient.invalidateQueries({ queryKey: postKeys.tagLists });
    },
  });
};

export type UpdatePostInput = {
  postId: string;
  fields: PostFields;
  /** Existing images to keep, in their new order. */
  keptImageIds: string[];
  /** New images, added after the kept ones. */
  newImages: File[];
  /** true = publish a draft together with this edit. */
  publish?: boolean;
};

export const useUpdatePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, fields, keptImageIds, newImages, publish }: UpdatePostInput) => {
      const formData = new FormData();
      if (publish) formData.append("status", "published");
      formData.append("category", fields.category);
      formData.append("title", fields.title);
      formData.append("description", fields.description);
      formData.append("content", fields.content);
      formData.append("tags", JSON.stringify(fields.tags));
      // "" removes a link.
      formData.append("externalLink", fields.externalLink.trim());
      formData.append("githubLink", fields.githubLink.trim());
      formData.append("keptImageIds", JSON.stringify(keptImageIds));
      for (const image of newImages) formData.append("images", image);
      return apiRequest<{ post: Post }>(postPath(postId), { method: "PATCH", formData }).then(
        (data) => data.post,
      );
    },
    onSuccess: (post) => {
      queryClient.setQueryData(postKeys.detail(post.id), post);
      queryClient.invalidateQueries({ queryKey: postKeys.lists });
      queryClient.invalidateQueries({ queryKey: postKeys.tagLists });
    },
  });
};

/** Makes a draft public (one-way: a published post can't become a draft again). */
export const usePublishPost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) =>
      apiRequest<{ post: Post }>(`${postPath(postId)}/publish`, { method: "POST" }).then(
        (data) => data.post,
      ),
    onSuccess: (post) => {
      queryClient.setQueryData(postKeys.detail(post.id), post);
      queryClient.invalidateQueries({ queryKey: postKeys.lists });
      queryClient.invalidateQueries({ queryKey: postKeys.tagLists });
    },
  });
};

/** A picture pasted or dropped into the editor, as it is stored. */
export type ContentImage = { url: string; width: number; height: number };

export const CONTENT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const CONTENT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Uploads one picture for the inside of a post's content and answers its https link.
 * It belongs to the post once the post is saved with it in its content.
 */
export const uploadContentImage = (file: File) => {
  const formData = new FormData();
  formData.append("image", file);
  return apiRequest<{ image: ContentImage }>("/posts/content-images", {
    method: "POST",
    formData,
  }).then((data) => data.image);
};

export const useDeletePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) =>
      apiRequest<{ deleted: true }>(postPath(postId), { method: "DELETE" }),
    onSuccess: (_data, postId) => {
      queryClient.removeQueries({ queryKey: postKeys.detail(postId) });
      queryClient.removeQueries({ queryKey: ["guide", postId] });
      queryClient.removeQueries({ queryKey: ["journey", postId] });
      queryClient.removeQueries({ queryKey: ["comments", postId] });
      queryClient.invalidateQueries({ queryKey: postKeys.lists });
      queryClient.invalidateQueries({ queryKey: postKeys.tagLists });
    },
  });
};

/** Like (liked: true) or unlike (liked: false). */
export const useSetPostLike = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, liked }: { postId: string; liked: boolean }) =>
      apiRequest<{ liked: boolean; likesCount: number }>(`${postPath(postId)}/like`, {
        method: liked ? "PUT" : "DELETE",
      }),
    onMutate: async ({ postId, liked }) => {
      await queryClient.cancelQueries({ queryKey: postKeys.detail(postId) });
      await queryClient.cancelQueries({ queryKey: postKeys.lists });
      const snapshot = snapshotPost(queryClient, postId);
      updateCachedPost(queryClient, postId, (post) => {
        const wasLiked = post.viewer?.liked ?? false;
        if (wasLiked === liked) return post;
        return {
          ...post,
          viewer: { liked, saved: post.viewer?.saved ?? false },
          counts: { ...post.counts, likes: Math.max(0, post.counts.likes + (liked ? 1 : -1)) },
        };
      });
      return { snapshot };
    },
    onError: (_error, { postId }, context) => {
      if (context) restorePost(queryClient, postId, context.snapshot);
    },
    onSuccess: (data, { postId }) => {
      // The server's count is the truth (others may have liked meanwhile).
      updateCachedPost(queryClient, postId, (post) => ({
        ...post,
        viewer: { liked: data.liked, saved: post.viewer?.saved ?? false },
        counts: { ...post.counts, likes: data.likesCount },
      }));
    },
    onSettled: () => invalidateScopedLists(queryClient, "liked"),
  });
};

/** Save (saved: true) or unsave (saved: false). */
export const useSetPostSave = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, saved }: { postId: string; saved: boolean }) =>
      apiRequest<{ saved: boolean; savesCount: number }>(`${postPath(postId)}/save`, {
        method: saved ? "PUT" : "DELETE",
      }),
    onMutate: async ({ postId, saved }) => {
      await queryClient.cancelQueries({ queryKey: postKeys.detail(postId) });
      await queryClient.cancelQueries({ queryKey: postKeys.lists });
      const snapshot = snapshotPost(queryClient, postId);
      updateCachedPost(queryClient, postId, (post) => {
        const wasSaved = post.viewer?.saved ?? false;
        if (wasSaved === saved) return post;
        return {
          ...post,
          viewer: { liked: post.viewer?.liked ?? false, saved },
          counts: { ...post.counts, saves: Math.max(0, post.counts.saves + (saved ? 1 : -1)) },
        };
      });
      return { snapshot };
    },
    onError: (_error, { postId }, context) => {
      if (context) restorePost(queryClient, postId, context.snapshot);
    },
    onSuccess: (data, { postId }) => {
      updateCachedPost(queryClient, postId, (post) => ({
        ...post,
        viewer: { liked: post.viewer?.liked ?? false, saved: data.saved },
        counts: { ...post.counts, saves: data.savesCount },
      }));
    },
    onSettled: () => invalidateScopedLists(queryClient, "saved"),
  });
};

/** Tell the API the post was shared (link copied, ...). The count comes back from it. */
export const useSharePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, platform }: { postId: string; platform: SharePlatform }) =>
      apiRequest<{ sharesCount: number }>(`${postPath(postId)}/shares`, {
        method: "POST",
        json: { platform },
      }),
    onSuccess: (data, { postId }) => {
      updateCachedPost(queryClient, postId, (post) => ({
        ...post,
        counts: { ...post.counts, shares: data.sharesCount },
      }));
    },
  });
};

/** Changes a post's comment count in every cache (after a comment is added or removed). */
export const setCachedCommentsCount = (
  queryClient: QueryClient,
  postId: string,
  change: (count: number) => number,
) => {
  updateCachedPost(queryClient, postId, (post) => ({
    ...post,
    counts: { ...post.counts, comments: Math.max(0, change(post.counts.comments)) },
  }));
};
