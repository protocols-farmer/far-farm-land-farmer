//src/components/pages/liked/AllLiked.tsx
"use client";

import PostFilterPage from "@/components/layouts/pages/posts/PostFilterPage";
import { useMe } from "@/lib/features/auth/authQueries";
import { Heart } from "lucide-react";
import AuthRequiredCard from "@/components/shared/AuthRequiredCard";

export default function AllLiked() {
  const { data: currentUser, isLoading } = useMe();

  // Until we know who is logged in, show nothing rather than "please log in".
  if (isLoading) return null;

  if (!currentUser) {
    return (
      <AuthRequiredCard
        title="Access locked"
        description="Please log in to see your liked posts."
      />
    );
  }
  return (
    <PostFilterPage
      title="Liked posts"
      subtitle="A collection of posts you have liked across the platform."
      icon={Heart}
      searchPlaceholder="Search your liked posts..."
      scope="liked"
    />
  );
}
