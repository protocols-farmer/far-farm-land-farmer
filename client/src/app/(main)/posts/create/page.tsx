// src/app/(main)/posts/create/page.tsx
import type { Metadata } from "next";
import CreatePost from "@/components/layouts/pages/posts/CreatePost";

export const metadata: Metadata = {
  title: "Create post",
  description: "Publish a new project, guide, blog, article, resource, showcase, or discussion on Far Farm Land.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <CreatePost />
    </div>
  );
}
export default page;
