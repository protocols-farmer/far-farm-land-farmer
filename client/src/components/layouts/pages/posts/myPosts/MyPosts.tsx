//src/components/pages/posts/myPosts/MyPosts.tsx
"use client";

import { useState } from "react";
import PostFilterPage from "@/components/layouts/pages/posts/PostFilterPage";
import { useMe } from "@/lib/features/auth/authQueries";
import { FolderKanban } from "lucide-react";
import AuthRequiredCard from "@/components/shared/AuthRequiredCard";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type MyPostsView = "published" | "drafts";

export default function MyPosts() {
  const { data: currentUser, isLoading } = useMe();
  const [view, setView] = useState<MyPostsView>("published");

  // Until we know who is logged in, show nothing rather than "please log in".
  if (isLoading) return null;

  if (!currentUser) {
    return (
      <AuthRequiredCard
        title="Workbench locked"
        description="Please log in to see the content you have created."
        actionText="to access your workspace"
      />
    );
  }

  const viewSwitch = (
    <Tabs value={view} onValueChange={(value) => setView(value as MyPostsView)}>
      <TabsList>
        <TabsTrigger value="published">Published</TabsTrigger>
        <TabsTrigger value="drafts">Drafts</TabsTrigger>
      </TabsList>
    </Tabs>
  );

  return view === "drafts" ? (
    <PostFilterPage
      key="drafts"
      title="My drafts"
      subtitle="Posts only you can see until you publish them."
      icon={FolderKanban}
      searchPlaceholder="Search your drafts..."
      authorId={currentUser.id}
      scope="drafts"
      actions={viewSwitch}
    />
  ) : (
    <PostFilterPage
      key="published"
      title="My posts"
      subtitle="A collection of all the content you have published."
      icon={FolderKanban}
      searchPlaceholder="Search your posts..."
      authorId={currentUser.id}
      actions={viewSwitch}
    />
  );
}
