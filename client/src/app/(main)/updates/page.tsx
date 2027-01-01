// src/app/(main)/updates/page.tsx
import type { Metadata } from "next";
import AllUpdates from "@/components/layouts/pages/updates/AllUpdates";

export const metadata: Metadata = {
  title: "Updates",
  description: "Official Far Farm Land releases, changelog notes, and community announcements.",
};

function page() {
  return (
    <div>
      <AllUpdates />
    </div>
  );
}
export default page;
