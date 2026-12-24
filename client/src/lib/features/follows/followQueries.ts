// src/lib/features/follows/followQueries.ts
//
// TanStack Query hooks for /follows. Follow and unfollow update the screen at once
// (optimistic) and roll back if the API refuses.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import type { PublicUserProfile } from "@/lib/features/profile/profileQueries";

export type FollowListType = "followers" | "following";

export type FollowListUser = {
  id: string;
  username: string;
  displayName: string;
  title: string | null;
  avatarUrl: string | null;
  followedAt: string;
};

export type FollowListPage = {
  users: FollowListUser[];
  nextCursor: string | null;
};

export type FollowStatus = {
  following: boolean;
  followsYou: boolean;
};

type FollowChangeResponse = { following: boolean; followersCount: number };

export const followKeys = {
  all: ["follows"] as const,
  status: (userId: string) => ["follows", "status", userId] as const,
  list: (userId: string, type: FollowListType) => ["follows", "list", userId, type] as const,
};

/** Does the logged-in user follow `userId`, and do they follow back? */
export const useFollowStatus = (userId: string, enabled: boolean) =>
  useQuery({
    queryKey: followKeys.status(userId),
    queryFn: ({ signal }) =>
      apiRequest<FollowStatus>(`/follows/${encodeURIComponent(userId)}/status`, { signal }),
    enabled: enabled && userId !== "",
  });

/** Followers or following of `userId`, 20 at a time, newest first. */
export const useFollowList = (userId: string, type: FollowListType, enabled: boolean) =>
  useInfiniteQuery({
    queryKey: followKeys.list(userId, type),
    queryFn: ({ pageParam, signal }) => {
      const query = pageParam === null ? "" : `?cursor=${encodeURIComponent(pageParam)}`;
      return apiRequest<FollowListPage>(
        `/follows/${encodeURIComponent(userId)}/${type}${query}`,
        { signal },
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && userId !== "",
  });

// Put a new followers count on every cached public profile of `userId`.
const setFollowersCount = (queryClient: QueryClient, userId: string, change: (count: number) => number) => {
  queryClient.setQueriesData<PublicUserProfile>({ queryKey: ["profile", "public"] }, (profile) =>
    profile && profile.id === userId
      ? { ...profile, followersCount: Math.max(0, change(profile.followersCount)) }
      : profile,
  );
};

const useFollowChange = (method: "PUT" | "DELETE") => {
  const queryClient = useQueryClient();
  const following = method === "PUT";
  return useMutation({
    mutationFn: (userId: string) =>
      apiRequest<FollowChangeResponse>(`/follows/${encodeURIComponent(userId)}`, { method }),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: followKeys.status(userId) });
      const previousStatus = queryClient.getQueryData<FollowStatus>(followKeys.status(userId));
      const wasFollowing = previousStatus?.following ?? !following;
      queryClient.setQueryData<FollowStatus>(followKeys.status(userId), {
        following,
        followsYou: previousStatus?.followsYou ?? false,
      });
      if (wasFollowing !== following) {
        setFollowersCount(queryClient, userId, (count) => count + (following ? 1 : -1));
      }
      return { previousStatus, wasFollowing };
    },
    onError: (_error, userId, context) => {
      if (context?.previousStatus) {
        queryClient.setQueryData(followKeys.status(userId), context.previousStatus);
      }
      if (context && context.wasFollowing !== following) {
        setFollowersCount(queryClient, userId, (count) => count + (following ? -1 : 1));
      }
    },
    onSuccess: (data, userId) => {
      // The server's count is the truth (others may have followed meanwhile).
      setFollowersCount(queryClient, userId, () => data.followersCount);
    },
    onSettled: (_data, _error, userId) => {
      queryClient.invalidateQueries({ queryKey: followKeys.status(userId) });
      // Lists change, and so does the logged-in user's own "following" count.
      queryClient.invalidateQueries({ queryKey: ["follows", "list"] });
      queryClient.invalidateQueries({ queryKey: ["profile", "public"] });
    },
  });
};

export const useFollow = () => useFollowChange("PUT");
export const useUnfollow = () => useFollowChange("DELETE");
