// src/lib/features/projectUpdate/journeyQueries.ts
//
// TanStack Query hooks for the journey of PROJECT posts (/posts/:postId/journey).
// Shapes are the API's own (server/src/features/posts/posts.types.ts).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import type { PartImage } from "@/lib/features/guideSection/guideQueries";

export const JOURNEY_CATEGORIES = [
  "FEATURE",
  "BUG_FIX",
  "REFACTOR",
  "DEPLOYMENT",
  "DOCUMENTATION",
  "CHORE",
  "OTHER",
] as const;
export type JourneyCategory = (typeof JOURNEY_CATEGORIES)[number];

export type JourneyEntry = {
  id: string;
  version: string;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  /** Plain text. */
  description: string;
  category: JourneyCategory;
  image: PartImage | null;
  linkUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export const journeyKeys = {
  list: (postId: string) => ["journey", postId] as const,
};

const journeyPath = (postId: string) => `/posts/${encodeURIComponent(postId)}/journey`;

/** Every entry of a project, newest date first. */
export const useJourney = (postId: string, enabled = true) =>
  useQuery({
    queryKey: journeyKeys.list(postId),
    queryFn: ({ signal }) =>
      apiRequest<{ entries: JourneyEntry[] }>(journeyPath(postId), { signal }).then(
        (data) => data.entries,
      ),
    enabled: enabled && postId !== "",
  });

export type JourneyFields = {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  description: string;
  category: JourneyCategory;
  /** "" = no link. */
  linkUrl: string;
  /** A new image, or null to keep (or not add) one. */
  image: File | null;
  /** Edit only: remove the current image. */
  removeImage: boolean;
};

const journeyFormData = (fields: JourneyFields, forEdit: boolean) => {
  const formData = new FormData();
  formData.append("version", fields.version.trim());
  formData.append("date", fields.date);
  formData.append("title", fields.title.trim());
  formData.append("description", fields.description.trim());
  formData.append("category", fields.category);
  formData.append("linkUrl", fields.linkUrl.trim());
  if (forEdit && fields.removeImage && fields.image === null) formData.append("removeImage", "true");
  if (fields.image !== null) formData.append("image", fields.image);
  return formData;
};

// Entries are sorted by date by the API; after a write the list is fetched again so the
// order is always the API's.
export const useCreateJourneyEntry = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fields: JourneyFields) =>
      apiRequest<{ entry: JourneyEntry }>(journeyPath(postId), {
        method: "POST",
        formData: journeyFormData(fields, false),
      }).then((data) => data.entry),
    onSettled: () => queryClient.invalidateQueries({ queryKey: journeyKeys.list(postId) }),
  });
};

export const useUpdateJourneyEntry = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entryId, fields }: { entryId: string; fields: JourneyFields }) =>
      apiRequest<{ entry: JourneyEntry }>(`${journeyPath(postId)}/${encodeURIComponent(entryId)}`, {
        method: "PATCH",
        formData: journeyFormData(fields, true),
      }).then((data) => data.entry),
    onSuccess: (entry) => {
      queryClient.setQueryData<JourneyEntry[]>(journeyKeys.list(postId), (entries) =>
        entries?.map((existing) => (existing.id === entry.id ? entry : existing)),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: journeyKeys.list(postId) }),
  });
};

export const useDeleteJourneyEntry = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entryId: string) =>
      apiRequest<{ deleted: true }>(`${journeyPath(postId)}/${encodeURIComponent(entryId)}`, {
        method: "DELETE",
      }),
    onSuccess: (_data, entryId) => {
      queryClient.setQueryData<JourneyEntry[]>(journeyKeys.list(postId), (entries) =>
        entries?.filter((entry) => entry.id !== entryId),
      );
    },
  });
};
