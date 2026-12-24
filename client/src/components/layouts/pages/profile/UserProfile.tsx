//src/components/pages/profile/UserProfile.tsx
"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { Link as LinkIcon, LayoutGrid, Share2, Check, UserPlus, UserMinus, Loader2, Flag } from "lucide-react";
import { FaXTwitter as Twitter } from "react-icons/fa6";
import { FaGithub as Github } from "react-icons/fa";

import { useMe } from "@/lib/features/auth/authQueries";
import { usePublicProfile } from "@/lib/features/profile/profileQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  useFollow,
  useFollowStatus,
  useUnfollow,
} from "@/lib/features/follows/followQueries";
import { useUiStore } from "@/lib/stores/uiStore";

import { Button } from "@/components/ui/button";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import PostFilterPage from "@/components/layouts/pages/posts/PostFilterPage";
import ReportContentDialog from "@/components/shared/ReportContentDialog";
import FollowListModal from "./FollowListModal";
import UserNotFound from "./UserNotFound";

const getInitials = (name: string | null | undefined): string => {
  if (!name) return "?";
  const words = name.split(" ").filter(Boolean);
  return (
    (words[0]?.charAt(0) ?? "") +
    (words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "")
  ).toUpperCase();
};

/** "https://www.example.com/a/b" -> "example.com/a/b", for display only. */
const displayUrl = (url: string) =>
  url.replace(/^https:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

// Links typed by users: new tab, no referrer, and not vouched for by us.
const EXTERNAL_LINK_REL = "noopener noreferrer nofollow ugc";

/**
 * 1. INTERNAL SKELETON
 */
const UserProfileSkeleton = () => (
  <div className="container mx-auto py-8 space-y-8 max-w-6xl">
    <div className="space-y-6">
      <Skeleton className="h-48 w-full md:h-72" />
      <div className="px-4 md:px-8">
        <div className="flex flex-col md:flex-row justify-between items-end -mt-16 gap-4">
          <Skeleton className="h-32 w-32 md:h-40 md:w-40 border-8 border-background" />
          <div className="flex gap-2 pb-2">
            <Skeleton className="h-10 w-10" />
            <Skeleton className="h-10 w-32" />
          </div>
        </div>
        <div className="mt-8 space-y-3">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-20 w-full max-w-3xl mt-4" />
        </div>
      </div>
    </div>
  </div>
);

/**
 * 2. MAIN USER PROFILE COMPONENT
 */
export default function UserProfile() {
  const params = useParams();
  const username = String(params.slug ?? params.username ?? "");
  const { data: currentUser } = useMe();
  const [isCopied, setIsCopied] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [followModalType, setFollowModalType] = useState<
    "followers" | "following" | null
  >(null);

  const { data: user, isPending, error, refetch } = usePublicProfile(username);
  const openAuthModal = useUiStore((state) => state.openAuthModal);
  const viewingSomeoneElse = Boolean(currentUser && user && currentUser.id !== user.id);
  const followStatus = useFollowStatus(user?.id ?? "", viewingSomeoneElse);
  const follow = useFollow();
  const unfollow = useUnfollow();

  if (isPending) return <UserProfileSkeleton />;
  if (error) {
    if (isApiError(error) && error.status === 404) {
      return <UserNotFound username={username} />;
    }
    return (
      <div className="container mx-auto py-20 flex flex-col items-center text-center">
        <h2 className="text-xl font-semibold">We couldn&apos;t load this profile</h2>
        <p className="text-muted-foreground mt-2 max-w-md">
          Please check your connection and try again.
        </p>
        <Button className="mt-8" variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const isMyProfile = currentUser?.id === user.id;

  const handleShare = async () => {
    const profileUrl = `${window.location.origin}/profile/${user.username}`;
    try {
      await navigator.clipboard.writeText(profileUrl);
      setIsCopied(true);
      toast.success("Profile link copied!");
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      toast.error("Failed to copy link");
    }
  };

  const isFollowing = followStatus.data?.following === true;
  const followBusy = follow.isPending || unfollow.isPending || followStatus.isPending;

  const handleFollowToggle = () => {
    if (!currentUser) {
      openAuthModal("follow");
      return;
    }
    if (!isFollowing && !currentUser.emailVerified) {
      toast.error("Please verify your email to follow people.");
      return;
    }
    const change = isFollowing ? unfollow : follow;
    change.mutate(user.id, {
      onError: (err) =>
        toast.error(getErrorMessage(err, "That didn't work. Please try again.")),
    });
  };

  return (
    <div className="max-w-6xl mx-auto py-8 px-4 space-y-12">
      <section className="relative">
        {/* Banner */}
        <div className="relative h-48 w-full bg-slate-900 overflow-hidden md:h-72">
          {user.bannerUrl ? (
            <Image
              src={user.bannerUrl}
              alt="Banner"
              fill
              className="object-cover"
              priority
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-indigo-900 via-slate-900 to-black opacity-80" />
          )}
        </div>

        <div className="px-4 md:px-8">
          <div className="flex flex-col md:flex-row justify-between items-end -mt-12 md:-mt-20 gap-4">
            <Avatar className="h-32 w-32 md:h-44 md:w-44 border-8 border-background">
              <AvatarImage
                src={user.avatarUrl ?? undefined}
                className="object-cover"
              />
              <AvatarFallback className="text-4xl bg-primary text-primary-foreground font-bold">
                {getInitials(user.displayName)}
              </AvatarFallback>
            </Avatar>

            <div className="flex gap-3 pb-2">
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11 shadow-sm"
                onClick={handleShare}
              >
                {isCopied ? (
                  <Check className="h-5 w-5 text-green-500" />
                ) : (
                  <Share2 className="h-5 w-5" />
                )}
              </Button>

              {!isMyProfile && (
                <Button
                  variant="outline"
                  size="icon"
                  className="h-11 w-11 shadow-sm"
                  aria-label="Report this profile"
                  title="Report this profile"
                  onClick={() => (currentUser ? setReporting(true) : openAuthModal("report this"))}
                >
                  <Flag className="h-5 w-5" />
                </Button>
              )}

              {isMyProfile ? (
                <Button
                  asChild
                  className="px-8 h-11 font-semibold"
                >
                  <Link href="/profile">
                     Edit my profile
      </Link>
                </Button>
              ) : (
                <Button
                  onClick={handleFollowToggle}
                  disabled={Boolean(currentUser) && followBusy}
                  className="px-10 h-11 font-semibold min-w-[140px]"
                  variant={isFollowing ? "secondary" : "default"}
                >
                  {currentUser && followStatus.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isFollowing ? (
                    <>
                      <UserMinus className="mr-2 h-4 w-4" /> Unfollow
                    </>
                  ) : (
                    <>
                      <UserPlus className="mr-2 h-4 w-4" /> Follow
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>

          <div className="mt-8 space-y-6">
            <div>
              <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
                {user.displayName}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-primary font-bold text-lg">
                <span>@{user.username}</span>
                {followStatus.data?.followsYou && (
                  <span className="text-xs bg-muted px-2 py-0.5 text-muted-foreground">
                    Follows you
                  </span>
                )}
                {user.title && (
                  <span className="text-xs bg-primary/10 px-2 py-0.5 max-w-full truncate">
                    {user.title}
                  </span>
                )}
              </div>
            </div>

            {user.bio && (
              <p className="text-lg text-muted-foreground leading-relaxed max-w-4xl whitespace-pre-line break-words">
                {user.bio}
              </p>
            )}

            {/* Stats Row */}
            <div className="flex flex-wrap gap-y-3 gap-x-8 text-sm font-semibold text-muted-foreground/80">
              <div className="flex items-center gap-6 pt-1 md:pt-0">
                <button
                  onClick={() => setFollowModalType("followers")}
                  className="text-foreground hover:text-primary hover:underline transition-colors focus:outline-none"
                >
                  <b className="text-xl">{user.followersCount}</b>{" "}
                  Followers
                </button>
                <button
                  onClick={() => setFollowModalType("following")}
                  className="text-foreground hover:text-primary hover:underline transition-colors focus:outline-none"
                >
                  <b className="text-xl">{user.followingCount}</b>{" "}
                  Following
                </button>
                <span className="text-foreground">
                  <b className="text-xl">{user.postsCount}</b> Posts{" "}
                </span>
              </div>
              <div className="flex items-center gap-6 min-w-0">
                {user.location && (
                  <span className="flex items-center gap-1.5 min-w-0 max-w-[16rem] truncate">
                     {user.location}
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                   Joined{" "}
                  {format(new Date(user.createdAt), "MMMM yyyy")}
                </span>
              </div>
            </div>

            {/* Social Links Row */}
            <div className="flex items-center gap-3 pt-2 min-w-0">
              {user.githubUrl && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="hover:bg-primary/10"
                  asChild
                >
                  <a href={user.githubUrl} target="_blank" rel={EXTERNAL_LINK_REL} title={user.githubUrl}>
                    <Github className="h-5 w-5" />
                  </a>
                </Button>
              )}
              {user.xUrl && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="hover:bg-primary/10"
                  asChild
                >
                  <a href={user.xUrl} target="_blank" rel={EXTERNAL_LINK_REL} title={user.xUrl}>
                    <Twitter className="h-5 w-5" />
                  </a>
                </Button>
              )}
              {user.websiteUrl && (
                <a
                  href={user.websiteUrl}
                  target="_blank"
                  rel={EXTERNAL_LINK_REL}
                  title={user.websiteUrl}
                  className="flex items-center gap-1.5 min-w-0 text-sm font-semibold text-muted-foreground hover:text-primary"
                >
                  <LinkIcon className="h-5 w-5 shrink-0" />
                  <span className="truncate max-w-[16rem]">{displayUrl(user.websiteUrl)}</span>
                </a>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="pt-10 border-t">
        <PostFilterPage
          title="Activity log"
          subtitle={`Everything shared by ${user.displayName}`}
          icon={LayoutGrid}
          authorId={user.id}
          searchPlaceholder={`Search within @${user.username}'s posts...`}
        />
      </section>
      {!isMyProfile && (
        <ReportContentDialog
          target={{ type: "user", username: user.username }}
          open={reporting}
          onOpenChange={setReporting}
        />
      )}
      <FollowListModal
        userId={user.id}
        type={followModalType}
        isOpen={followModalType !== null}
        onClose={() => setFollowModalType(null)}
      />
    </div>
  );
}
