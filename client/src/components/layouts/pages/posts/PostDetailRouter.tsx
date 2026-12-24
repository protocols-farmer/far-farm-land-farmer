// src/components/layouts/pages/posts/PostDetailRouter.tsx
"use client";

import { usePost } from "@/lib/features/posts/postQueries";
import { Skeleton } from "@/components/ui/skeleton";
import ProjectsDetails from "../projects/ProjectsDetails";
import GuideDetails from "../guides/GuideDetails";
import BlogDetails from "../blogs/BlogDetails";
import ArticleDetails from "../articles/ArticleDetails";
import ResourceDetails from "../resources/ResourceDetails";
import ShowcaseDetails from "../showcases/ShowcaseDetails";
import DiscussionDetails from "../discussions/DiscussionDetails";
import PostDetailView from "./PostDetailView";

const views = {
  PROJECT: ProjectsDetails,
  GUIDE: GuideDetails,
  BLOG: BlogDetails,
  ARTICLE: ArticleDetails,
  RESOURCE: ResourceDetails,
  SHOWCASE: ShowcaseDetails,
  DISCUSSION: DiscussionDetails,
} as const;

/** Every post lives at /posts/[id]; this picks the page layout for its category. */
export default function PostDetailRouter({ postId }: { postId: string }) {
  const { data: post, isLoading } = usePost(postId);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-6 py-8">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  // Unknown or missing posts fall back to the generic view, which shows the error state.
  const View = post ? views[post.category] : PostDetailView;
  return <View postId={postId} />;
}
