// src/components/pages/profile/FollowListModal.tsx
"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useFollowList } from "@/lib/features/follows/followQueries";
import { getErrorMessage } from "@/lib/api/client";

const getInitials = (name: string) => {
  if (!name) return "?";
  const words = name.split(" ").filter(Boolean);
  return (
    (words[0]?.charAt(0) ?? "") +
    (words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "")
  ).toUpperCase();
};

const TITLES = { followers: "Followers", following: "Following" } as const;

interface FollowListModalProps {
  userId: string;
  type: "followers" | "following" | null;
  isOpen: boolean;
  onClose: () => void;
}

export default function FollowListModal({
  userId,
  type,
  isOpen,
  onClose,
}: FollowListModalProps) {
  const list = useFollowList(userId, type ?? "followers", isOpen && type !== null);
  const users = list.data?.pages.flatMap((page) => page.users) ?? [];

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md border-border">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">
            {type ? TITLES[type] : ""}
          </DialogTitle>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto pr-2 -mr-2 space-y-2 mt-4 custom-scrollbar">
          {list.isPending ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-primary/60" />
            </div>
          ) : list.isError ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-muted-foreground">
              <p className="font-medium">
                {getErrorMessage(list.error, "We couldn't load this list.")}
              </p>
              <Button variant="outline" size="sm" onClick={() => list.refetch()}>
                Try again
              </Button>
            </div>
          ) : users.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
              <p className="font-medium">
                {type === "followers" ? "No followers yet." : "Not following anyone yet."}
              </p>
              <p className="text-xs opacity-60">
                This guild seems quiet for now.
              </p>
            </div>
          ) : (
            <>
              {users.map((user) => (
                <Link
                  key={user.id}
                  href={`/profile/${user.username}`}
                  onClick={onClose}
                  className="flex items-center justify-between p-3 hover:bg-muted/50 transition-all group border border-transparent hover:border-border"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <Avatar className="h-11 w-11 border border-border shadow-sm">
                      <AvatarImage
                        src={user.avatarUrl ?? undefined}
                        className="object-cover"
                      />
                      <AvatarFallback className="font-bold text-xs bg-primary/10 text-primary">
                        {getInitials(user.displayName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex flex-col min-w-0">
                      <span className="text-sm font-bold group-hover:text-primary transition-colors leading-tight truncate">
                        {user.displayName}
                      </span>
                      <span className="text-xs text-muted-foreground truncate">
                        @{user.username}
                        {user.title ? `, ${user.title}` : ""}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
              {list.hasNextPage && (
                <div className="flex flex-col items-center gap-2 pt-2">
                  {list.isFetchNextPageError && (
                    <p className="text-xs font-bold text-destructive/70">
                      Couldn&apos;t load more.
                    </p>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={list.isFetchingNextPage}
                    onClick={() => list.fetchNextPage()}
                  >
                    {list.isFetchingNextPage && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    {list.isFetchingNextPage
                      ? "Loading..."
                      : list.isFetchNextPageError
                        ? "Try again"
                        : "Load more"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
