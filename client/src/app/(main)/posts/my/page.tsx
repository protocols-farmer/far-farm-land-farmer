// src/app/(main)/posts/my/page.tsx
import { Suspense } from "react";
import MyPosts from "@/components/layouts/pages/posts/myPosts/MyPosts";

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
