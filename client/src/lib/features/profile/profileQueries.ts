// src/lib/features/profile/profileQueries.ts
//
// TanStack Query hooks for the profile API. Every change answers with the updated
// user, which goes straight into the ["auth", "me"] query.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, apiUpload } from "@/lib/api/client";
import type { ThemePreference, User, UserRole } from "@/lib/features/auth/authTypes";
import { setSignedInUser } from "@/lib/features/auth/authQueries";

/** What anyone (even logged out) sees at GET /profile/u/:username. */
export type PublicUserProfile = {
  id: string;
  username: string;
  displayName: string;
  bio: string | null;
  title: string | null;
  location: string | null;
  githubUrl: string | null;
  xUrl: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  role: UserRole;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  createdAt: string;
};

/** PATCH /profile: only the fields that changed. null removes an optional field. */
export type UpdateProfileBody = Partial<{
  username: string;
  displayName: string;
  bio: string | null;
  title: string | null;
  location: string | null;
  githubUrl: string | null;
  xUrl: string | null;
  websiteUrl: string | null;
}>;

// Same limits as server/src/features/profile/profile.types.ts.
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const BANNER_MAX_BYTES = 8 * 1024 * 1024;

export const profileKeys = {
  public: (username: string) => ["profile", "public", username.toLowerCase()] as const,
};

export const usePublicProfile = (username: string) =>
  useQuery({
    queryKey: profileKeys.public(username),
    queryFn: async ({ signal }) => {
      const data = await apiRequest<{ profile: PublicUserProfile }>(
        `/profile/u/${encodeURIComponent(username)}`,
        { signal },
      );
      return data.profile;
    },
    enabled: username !== "",
  });

export const useUpdateProfile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateProfileBody) =>
      apiRequest<{ user: User }>("/profile", { method: "PATCH", json: body }),
    onSuccess: (data) => {
      setSignedInUser(queryClient, data.user);
      queryClient.invalidateQueries({ queryKey: ["profile", "public"] });
    },
  });
};

/**
 * PUT /profile/theme: saves the colour theme on the account (no verified email needed).
 * The page has already switched; this only keeps the choice for the next login.
 */
export const useUpdateTheme = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (theme: ThemePreference) =>
      apiRequest<{ user: User }>("/profile/theme", { method: "PUT", json: { theme } }),
    onSuccess: (data) => {
      setSignedInUser(queryClient, data.user);
    },
  });
};

export type ImageKind = "avatar" | "banner";

export const useUploadProfileImage = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      kind: ImageKind;
      file: Blob;
      onProgress: (percent: number) => void;
    }) => apiUpload<{ user: User }>(`/profile/${input.kind}`, input.file, input.onProgress),
    onSuccess: (data) => {
      setSignedInUser(queryClient, data.user);
      queryClient.invalidateQueries({ queryKey: ["profile", "public"] });
    },
  });
};

export const useRemoveProfileImage = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kind: ImageKind) =>
      apiRequest<{ user: User }>(`/profile/${kind}`, { method: "DELETE" }),
    onSuccess: (data) => {
      setSignedInUser(queryClient, data.user);
      queryClient.invalidateQueries({ queryKey: ["profile", "public"] });
    },
  });
};
