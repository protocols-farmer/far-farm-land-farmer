// src/app/(main)/liked/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import AllLiked from "@/components/layouts/pages/liked/AllLiked";

export const metadata: Metadata = {
  title: "Liked posts",
  description: "Posts, projects, and guides you've liked on Far Farm Land.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <Suspense fallback={null}>
        <AllLiked />
      </Suspense>
    </div>
  );
}
export default page;
