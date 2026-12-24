// src/app/(main)/saved/page.tsx
import { Suspense } from "react";
import AllSaved from "@/components/layouts/pages/saved/AllSaved";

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
