// src/app/(main)/profile/page.tsx
import type { Metadata } from "next";
import MyProfile from "@/components/layouts/pages/profile/MyProfile";

export const metadata: Metadata = {
  title: "My profile",
  description: "Manage your Far Farm Land profile, bio, avatar, and published posts.",
  robots: { index: false, follow: false },
};

function page() {
  return (
    <div>
      <MyProfile />
    </div>
  );
}
export default page;
