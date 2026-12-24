// src/app/(main)/posts/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import AllPosts from "@/components/layouts/pages/posts/AllPosts";
import AllProjects from "@/components/layouts/pages/projects/AllProjects";
import AllGuides from "@/components/layouts/pages/guides/AllGuides";
import AllBlogs from "@/components/layouts/pages/blogs/AllBlogs";
import AllArticles from "@/components/layouts/pages/articles/AllArticles";
import AllResources from "@/components/layouts/pages/resources/AllResources";
import AllShowcases from "@/components/layouts/pages/showcases/AllShowCases";
import AllDiscussions from "@/components/layouts/pages/discussions/AllDiscussions";

const byCategory: Record<string, { page: React.ComponentType; title: string }> = {
  PROJECT: { page: AllProjects, title: "Projects" },
  GUIDE: { page: AllGuides, title: "Guides" },
  BLOG: { page: AllBlogs, title: "Blogs" },
  ARTICLE: { page: AllArticles, title: "Articles" },
  RESOURCE: { page: AllResources, title: "Resources" },
  SHOWCASE: { page: AllShowcases, title: "Showcases" },
  DISCUSSION: { page: AllDiscussions, title: "Discussions" },
};

type Props = { searchParams: Promise<{ category?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { category } = await searchParams;
  return {
    title: byCategory[category ?? ""]?.title ?? "All posts",
    description: "Explore projects, blogs, resources and more from the community.",
  };
}

export default async function PostsPage({ searchParams }: Props) {
  const { category } = await searchParams;
  const Page = byCategory[category ?? ""]?.page ?? AllPosts;
  return (
    // useSearchParams inside the filter page needs a Suspense boundary.
    <Suspense>
      <Page key={category ?? "all"} />
    </Suspense>
  );
}
