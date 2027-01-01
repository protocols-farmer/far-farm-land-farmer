// src/app/(main)/updates/create/page.tsx
import type { Metadata } from "next";
import CreateUpdatePage from "@/components/layouts/pages/updates/CreateUpdates";

export const metadata: Metadata = {
  title: "Create update",
  description: "Publish an official release note or announcement on Far Farm Land.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <CreateUpdatePage />
    </div>
  );
}
export default page;
