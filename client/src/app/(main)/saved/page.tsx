// src/app/(main)/saved/page.tsx
import type { Metadata } from "next";
import { Suspense } from "react";
import AllSaved from "@/components/layouts/pages/saved/AllSaved";

export const metadata: Metadata = {
  title: "Saved posts",
  description: "Posts, guides, and resources you've saved for later on Far Farm Land.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <Suspense fallback={null}>
        <AllSaved />
      </Suspense>
    </div>
  );
}
export default page;
