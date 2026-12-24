// src/app/(main)/liked/page.tsx
import { Suspense } from "react";
import AllLiked from "@/components/layouts/pages/liked/AllLiked";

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
