//src/components/shared/PostAuthor.tsx
"use client";

import React from "react";
import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { PostAuthor } from "@/lib/features/posts/postQueries";

/** Shown in place of a name when the author deleted their account. */
export const DELETED_USER_NAME = "Deleted user";

export const authorName = (author: PostAuthor | null) =>
  author ? author.displayName : DELETED_USER_NAME;

export const authorInitials = (author: PostAuthor | null) => {
  if (!author) return "?";
  const words = author.displayName.split(" ").filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return (first + last).toUpperCase() || author.username.slice(0, 2).toUpperCase();
};

/** A link to the author's profile, or plain text when the account is gone. */
export function AuthorLink({
  author,
  className,
  children,
}: {
  author: PostAuthor | null;
  className?: string;
  children: React.ReactNode;
}) {
  if (!author) return <div className={className}>{children}</div>;
  return (
    <Link href={`/profile/${author.username}`} className={className}>
      {children}
    </Link>
  );
}

/** The author's avatar, with initials while it loads or when there is none. */
export function AuthorAvatar({
  author,
  className,
  imageClassName,
  fallbackClassName,
}: {
  author: PostAuthor | null;
  className?: string;
  imageClassName?: string;
  fallbackClassName?: string;
}) {
  return (
    <Avatar className={className}>
      <AvatarImage
        src={author?.avatarUrl ?? undefined}
        alt={authorName(author)}
        className={imageClassName}
      />
      <AvatarFallback className={fallbackClassName}>{authorInitials(author)}</AvatarFallback>
    </Avatar>
  );
}
