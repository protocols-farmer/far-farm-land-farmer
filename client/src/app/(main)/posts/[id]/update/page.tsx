// src/app/(main)/posts/[id]/update/page.tsx
import type { Metadata } from "next";
import UpdatePostPage from "@/components/layouts/pages/posts/UpdatePost";

export const metadata: Metadata = {
  title: "Edit post",
  description: "Edit your post, project, or guide on Far Farm Land.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <UpdatePostPage />
    </div>
  );
}
export default page;
