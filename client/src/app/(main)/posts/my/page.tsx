// src/app/(main)/posts/my/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import MyPosts from "@/components/layouts/pages/posts/myPosts/MyPosts";

export const metadata: Metadata = {
  title: "My posts",
  description: "Manage your published posts, drafts, project journeys, and guides on Far Farm Land.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <Suspense fallback={null}>
        <MyPosts />
      </Suspense>
    </div>
  );
}
export default page;
