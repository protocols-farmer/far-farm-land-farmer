//src/components/pages/projects/ProjectInteractionHub.tsx
"use client";

import type { PostSummary } from "@/lib/features/posts/postQueries";
import ActionButtons from "@/components/shared/ActionButtons";
import PostStatsBar from "./PostStatsBar";

interface ProjectInteractionHubProps {
  post: PostSummary;
}

export default function ProjectInteractionHub({
  post,
}: ProjectInteractionHubProps) {
  return (
    <div className="space-y-4 border bg-card p-4">
      <PostStatsBar
        viewsCount={post.counts.views}
        commentsCount={post.counts.comments}
      />

      <ActionButtons post={post} />
    </div>
  );
}
