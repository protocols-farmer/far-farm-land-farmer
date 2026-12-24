// src/app/(main)/posts/[id]/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import PostDetailRouter from "@/components/layouts/pages/posts/PostDetailRouter";
import { API_URL } from "@/lib/api/client";
import type { Post } from "@/lib/features/posts/postQueries";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  // Public data only (no cookies): the title and description for the tab and link
  // previews. Any failure just falls back to a plain title.
  try {
    const response = await fetch(`${API_URL}/posts/${encodeURIComponent(id)}`, {
      next: { revalidate: 300 },
    });
    if (!response.ok) return { title: "Post" };
    const { post } = (await response.json()) as { post: Post };
    return {
      title: post.title,
      description: post.description,
      openGraph: {
        title: post.title,
        description: post.description,
        images: post.images[0] ? [{ url: post.images[0].url }] : [],
      },
    };
  } catch (error) {
    console.error(`[posts] metadata for ${id} could not be loaded`, error);
    return { title: "Post" };
  }
}

export default async function PostDetailsPage({ params }: Props) {
  const { id } = await params;
  return (
    <Suspense>
      <PostDetailRouter postId={id} />
    </Suspense>
  );
}
