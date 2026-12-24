"use client";

import PostFilterPage from "@/components/layouts/pages/posts/PostFilterPage";
import { useMe } from "@/lib/features/auth/authQueries";
import { Bookmark } from "lucide-react";
import AuthRequiredCard from "@/components/shared/AuthRequiredCard";

export default function AllSaved() {
  const { data: currentUser, isLoading } = useMe();

  // Until we know who is logged in, show nothing rather than "please log in".
  if (isLoading) return null;

  if (!currentUser) {
    return (
      <AuthRequiredCard
        title="Collection locked"
        description="Please log in to see your personal collection of saved items."
        actionText="to access your library"
      />
    );
  }
  return (
    <PostFilterPage
      title="Saved posts"
      subtitle="Your personal collection of saved items for later."
      icon={Bookmark}
      searchPlaceholder="Search your saved posts..."
      scope="saved"
    />
  );
}
