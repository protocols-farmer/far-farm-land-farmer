//src/components/layouts/header/UserAccountNav.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, Settings, User, Bookmark, Loader2 } from "lucide-react";
import toast from "react-hot-toast";

import { useLogout, useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const getInitials = (name: string | null | undefined): string => {
  if (!name) return "U";
  const words = name.split(" ").filter(Boolean);
  if (words.length === 0) return "U";
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
};

export function UserAccountNav() {
  const router = useRouter();
  const { data: currentUser } = useMe();
  const logout = useLogout();
  const [isImageLoading, setIsImageLoading] = useState(true);

  // Cloudinary URLs carry a version, so a new picture is a new URL: no cache busting needed.
  const avatarUrl = currentUser?.avatarUrl ?? undefined;

  const handleLogout = () => {
    logout.mutate(undefined, {
      // This device is logged out either way (the API clears the cookies first).
      onError: (error) => toast.error(getErrorMessage(error)),
      onSettled: () => router.replace("/"),
    });
  };

  if (!currentUser) {
    return (
      <Button asChild variant="default" size="sm" className="rounded-none">
        <Link href="/login">Log in</Link>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="relative h-9 w-9 ring-offset-background transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Avatar className="h-9 w-9" key={avatarUrl}>
            <AvatarImage
              src={avatarUrl}
              alt={currentUser.displayName}
              onLoad={() => setIsImageLoading(false)}
              onError={() => setIsImageLoading(false)}
              className={cn(
                "aspect-square h-full w-full transition-opacity duration-300",
                isImageLoading ? "opacity-0" : "opacity-100",
              )}
            />
            <AvatarFallback
              className={cn(
                "font-medium",
                isImageLoading && avatarUrl && "animate-pulse bg-muted",
              )}
            >
              {getInitials(currentUser.displayName)}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent className="w-56" align="end" sideOffset={8}>
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-semibold text-foreground truncate">
              {currentUser.displayName}
            </p>
            <p className="text-xs text-muted-foreground truncate">
              {currentUser.email}
            </p>
          </div>
        </DropdownMenuLabel>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href="/profile">
              <User className="mr-2 h-4 w-4" />
              <span>Profile</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href="/saved">
              <Bookmark className="mr-2 h-4 w-4" />
              <span>Saved items</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href="/settings">
              <Settings className="mr-2 h-4 w-4" />
              <span>Settings</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onClick={handleLogout}
          disabled={logout.isPending}
          className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
        >
          {logout.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <LogOut className="mr-2 h-4 w-4" />
          )}
          <span>{logout.isPending ? "Logging out..." : "Log out"}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
