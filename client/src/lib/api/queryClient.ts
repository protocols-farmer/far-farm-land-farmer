// src/lib/api/queryClient.ts
import { MutationCache, QueryClient } from "@tanstack/react-query";
import { isApiError } from "./client";
import { siteKeys } from "@/lib/features/site/siteQueries";

/** One QueryClient per browser tab (created once in QueryProvider). */
export const makeQueryClient = () => {
  const queryClient: QueryClient = new QueryClient({
    // A change refused because maintenance just started: show the banner now, not at
    // the next check of /site.
    mutationCache: new MutationCache({
      onError: (error) => {
        if (isApiError(error) && error.code === "MAINTENANCE_MODE") {
          queryClient.invalidateQueries({ queryKey: siteKeys.public });
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // A 4xx answer won't change by asking again (wrong input, not logged in, not
        // found, rate limited). Only network errors and 5xx are retried, twice.
        retry: (failureCount, error) => {
          if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
      },
      mutations: {
        // Never repeat a login, a register or a password change on its own.
        retry: false,
      },
    },
  });
  return queryClient;
};
