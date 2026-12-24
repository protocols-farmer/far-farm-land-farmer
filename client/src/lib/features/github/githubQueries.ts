// client/src/lib/features/github/githubQueries.ts
//
// The GitHub card of a project: GET /github/card?url=...
// The API keeps each card 10 minutes; here it stays fresh for 5, so moving between
// pages never asks again.
import { useQuery } from "@tanstack/react-query";
import { apiRequest, isApiError } from "@/lib/api/client";
import type { GitHubResponseDto } from "./githubTypes";

export const githubKeys = {
  all: ["github"] as const,
  card: (url: string) => ["github", "card", url] as const,
};

export const useGitHubCard = (url: string | null | undefined) => {
  const link = url?.trim() ?? "";
  return useQuery({
    queryKey: githubKeys.card(link),
    queryFn: ({ signal }) =>
      apiRequest<{ card: GitHubResponseDto }>(
        `/github/card?url=${encodeURIComponent(link)}`,
        { signal },
      ).then((data) => data.card),
    enabled: link !== "",
    staleTime: 5 * 60 * 1000,
    // A bad link or a missing repository won't fix itself: only retry GitHub outages.
    retry: (failureCount, error) =>
      failureCount < 1 && isApiError(error) && error.status >= 500,
  });
};

/** What to tell the reader when the card can't be shown. */
export const getGitHubCardProblem = (
  error: unknown,
): { title: string; description: string } => {
  if (isApiError(error)) {
    if (error.code === "GITHUB_NOT_FOUND") {
      return {
        title: "Repository not found",
        description: "It may be private, renamed or deleted on GitHub.",
      };
    }
    if (error.code === "INVALID_GITHUB_LINK") {
      return {
        title: "Not a GitHub link",
        description: error.message,
      };
    }
  }
  return {
    title: "GitHub details unavailable",
    description: "GitHub couldn't be reached right now. Please try again later.",
  };
};
