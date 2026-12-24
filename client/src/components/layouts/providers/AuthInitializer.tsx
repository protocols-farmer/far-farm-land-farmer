//src/components/layouts/providers/AuthInitializer.tsx
"use client";

import React, { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authKeys, useMe } from "@/lib/features/auth/authQueries";
import { chatKeys, friendKeys } from "@/lib/features/chat/chatQueries";
import { notificationKeys } from "@/lib/features/notifications/notificationsQueries";
import { useChatStore } from "@/lib/stores/chatStore";
import type { User } from "@/lib/features/auth/authTypes";
import { Button } from "@/components/ui/button";
import VerificationBanner from "../pages/auth/VerificationBanner";

export default function AuthInitializer({
  children,
}: {
  children: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  const { data: me, isError, refetch, isFetching } = useMe();

  // Every time the user changes in the query cache (login, logout, another tab logged
  // in as someone else), drop the chat, friends and notification data of the previous
  // person. This runs when the cache changes, before React re-renders, so nobody sees
  // someone else's data. Logging out already clears everything (clearSignedInUser).
  useEffect(() => {
    let lastSynced: User | null | undefined = undefined;
    const sync = (user: User | null | undefined) => {
      if (user === undefined || user === lastSynced) return;
      const previousId = lastSynced?.id ?? null;
      const nextId = user?.id ?? null;
      if (lastSynced !== undefined && previousId !== nextId) {
        queryClient.resetQueries({ queryKey: chatKeys.all });
        queryClient.resetQueries({ queryKey: friendKeys.all });
        queryClient.resetQueries({ queryKey: notificationKeys.all });
        useChatStore.getState().clearChatState();
      }
      lastSynced = user;
    };

    sync(queryClient.getQueryData<User | null>(authKeys.me));
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const [scope, name] = event.query.queryKey;
      if (scope !== authKeys.me[0] || name !== authKeys.me[1]) return;
      sync(event.query.state.data as User | null | undefined);
    });
  }, [queryClient]);

  // The API could not be reached (after the automatic retries).
  const unreachable = isError && me === undefined;

  if (me === undefined) {
    return (
      <div className="flex flex-col items-center justify-center h-screen w-full bg-background animate-in fade-in duration-500">
        <div className="mx-auto flex w-full max-w-105 flex-col items-center space-y-10 text-center">

          <div className="space-y-4 w-full">
            <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">Loading your account</h1>
            <p className="text-muted-foreground font-medium text-sm leading-relaxed">
              This usually takes a second.
            </p>

            <div className="border bg-muted/20 p-6 text-sm text-left w-full space-y-3">
              <p className="font-bold text-xs text-primary">
                Current status
              </p>
              <p className="text-muted-foreground leading-relaxed">
                {unreachable
                  ? "We couldn't reach Far Farm Land. Check your connection and try again."
                  : "Fetching your profile..."}
              </p>
              {unreachable && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => refetch()}
                  disabled={isFetching}
                >
                  Try again
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <VerificationBanner />
      {children}
    </>
  );
}
