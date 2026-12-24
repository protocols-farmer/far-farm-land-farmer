// src/components/layouts/providers/QueryProvider.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { QueryClientProvider } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { makeQueryClient } from "@/lib/api/queryClient";
import { setSessionEndedHandler } from "@/lib/api/client";
import {
  authKeys,
  clearSignedInUser,
  listenForAuthChanges,
} from "@/lib/features/auth/authQueries";

export default function QueryProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(makeQueryClient);
  const router = useRouter();

  // When the API says the session is over (revoked elsewhere, refresh failed, banned),
  // forget the user and every piece of their data in this tab.
  useEffect(() => {
    setSessionEndedHandler((reason) => {
      const wasLoggedIn = Boolean(queryClient.getQueryData(authKeys.me));
      clearSignedInUser(queryClient);

      if (reason === "banned") {
        router.replace("/login?status=banned");
        return;
      }
      if (wasLoggedIn) {
        toast("You've been logged out. Please log in again.");
      }
    });
  }, [queryClient, router]);

  // Another tab logged in, logged out, verified its email or deleted the account:
  // ask the API who we are now.
  useEffect(
    () =>
      listenForAuthChanges(() => {
        queryClient.invalidateQueries({ queryKey: authKeys.me });
      }),
    [queryClient],
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
