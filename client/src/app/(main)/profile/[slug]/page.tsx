// src/app/(main)/profile/[slug]/page.tsx

import { Suspense } from "react";

import ProfileBackLink from "@/components/layouts/pages/profile/ProfileBackLink";
import UserProfile from "@/components/layouts/pages/profile/UserProfile";

function page() {
  return (
    <div>
      {/* Above the profile, so it shows while loading and for a missing user too. */}
      <Suspense fallback={null}>
        <div className="mx-auto max-w-6xl px-4 pt-6 empty:hidden">
          <ProfileBackLink />
        </div>
      </Suspense>
      <Suspense fallback={null}>
        <UserProfile />
      </Suspense>
    </div>
  );
}
export default page;
