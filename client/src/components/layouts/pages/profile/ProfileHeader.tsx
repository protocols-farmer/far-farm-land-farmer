//src/components/pages/profile/ProfileHeader.tsx
"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { format } from "date-fns";
import { Link as LinkIcon, ImageIcon, BadgeCheck, MailWarning } from "lucide-react";
import { FaXTwitter as Twitter } from "react-icons/fa6";
import { FaGithub as Github } from "react-icons/fa";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import type { User } from "@/lib/features/auth/authTypes";
import { usePublicProfile } from "@/lib/features/profile/profileQueries";
import FollowListModal from "./FollowListModal";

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

// Links typed by users: open in a new tab, never pass our page to them, and tell
// search engines we don't vouch for them.
const EXTERNAL_LINK_REL = "noopener noreferrer nofollow ugc";

interface ProfileHeaderProps {
  user: User;
  canEdit: boolean;
  onEdit: () => void;
}

export default function ProfileHeader({ user, canEdit, onEdit }: ProfileHeaderProps) {
  const [followModalType, setFollowModalType] = useState<
    "followers" | "following" | null
  >(null);
  // Counts come from the public profile, so they match what everyone else sees.
  const { data: publicProfile } = usePublicProfile(user.username);
  return (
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
          <div className="w-full h-full bg-gradient-to-br from-indigo-900 via-slate-900 to-black opacity-80 flex items-center justify-center">
            <ImageIcon className="w-12 h-12 text-white/20" />
          </div>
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
              asChild
              className="px-6 h-11 font-semibold shadow-sm"
            >
              <Link href="/posts/my">
                 My posts
              </Link>
            </Button>

            {canEdit ? (
              <Button
                onClick={onEdit}
                className="px-8 h-11 font-semibold"
              >
                 Edit profile
              </Button>
            ) : (
              <Button asChild className="px-8 h-11 font-semibold">
                <Link href="/verify-email">Verify email to edit</Link>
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
              {user.title && (
                <span className="text-xs bg-primary/10 px-2 py-0.5 max-w-full truncate">
                  {user.title}
                </span>
              )}
              {user.emailVerified ? (
                <span className="flex items-center gap-1 text-xs font-semibold text-green-600 dark:text-green-400">
                  <BadgeCheck className="h-4 w-4" /> Email verified
                </span>
              ) : (
                <Link
                  href="/verify-email"
                  className="flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                >
                  <MailWarning className="h-4 w-4" /> Email not verified
                </Link>
              )}
            </div>
          </div>

          {user.bio && (
            <p className="text-lg text-muted-foreground leading-relaxed max-w-4xl whitespace-pre-line break-words">
              {user.bio}
            </p>
          )}

          <div className="flex flex-wrap gap-y-3 gap-x-8 text-sm font-semibold text-muted-foreground/80">
            <div className="flex items-center gap-6 pt-1 md:pt-0">
              <button
                onClick={() => setFollowModalType("followers")}
                className="text-foreground hover:text-primary hover:underline transition-colors focus:outline-none"
              >
                <b className="text-xl">{publicProfile?.followersCount ?? 0}</b> Followers
              </button>
              <button
                onClick={() => setFollowModalType("following")}
                className="text-foreground hover:text-primary hover:underline transition-colors focus:outline-none"
              >
                <b className="text-xl">{publicProfile?.followingCount ?? 0}</b> Following
              </button>

              <span className="text-foreground">
                <b className="text-xl">{publicProfile?.postsCount ?? 0}</b> Posts
              </span>
            </div>
            <div className="flex items-center gap-6 min-w-0">
              {user.location && (
                <span className="flex items-center gap-1.5 min-w-0 max-w-[16rem] truncate">
                   {user.location}
                </span>
              )}
              <span className="flex items-center gap-1.5">
                 Joined {format(new Date(user.createdAt), "MMMM yyyy")}
              </span>
            </div>
          </div>

          {/* Social links */}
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
      <FollowListModal
        userId={user.id}
        type={followModalType}
        isOpen={followModalType !== null}
        onClose={() => setFollowModalType(null)}
      />
    </section>
  );
}
