// src/lib/features/guideSection/guideQueries.ts
//
// TanStack Query hooks for the steps and sections of GUIDE posts. The guide page loads
// the outline (titles only) once, then one full step at a time. Every write answers
// with the new outline and the changed step, which go straight into the cache.
// Shapes are the API's own (server/src/features/posts/posts.types.ts).
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

// ---------------------------------------------------------------- shapes

export type PartImage = { url: string; width: number; height: number };

export type GuideSection = {
  id: string;
  title: string | null;
  /** HTML, already sanitized by the API. */
  content: string;
  videoUrl: string | null;
  image: PartImage | null;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type GuideStep = {
  id: string;
  title: string;
  /** HTML, already sanitized by the API. */
  description: string;
  position: number;
  sections: GuideSection[];
  createdAt: string;
  updatedAt: string;
};

export type GuideSectionOutline = {
  id: string;
  title: string | null;
  position: number;
  hasImage: boolean;
  hasVideo: boolean;
};

export type GuideStepOutline = {
  id: string;
  title: string;
  position: number;
  sections: GuideSectionOutline[];
};

type GuideWriteResponse = { steps: GuideStepOutline[]; step: GuideStep | null };

export const MAX_STEPS_PER_GUIDE = 50;
export const MAX_SECTIONS_PER_STEP = 30;

// ---------------------------------------------------------------- keys

export const guideKeys = {
  all: (postId: string) => ["guide", postId] as const,
  outline: (postId: string) => ["guide", postId, "outline"] as const,
  step: (postId: string, stepId: string) => ["guide", postId, "step", stepId] as const,
};

const stepsPath = (postId: string) => `/posts/${encodeURIComponent(postId)}/steps`;
const stepPath = (postId: string, stepId: string) =>
  `${stepsPath(postId)}/${encodeURIComponent(stepId)}`;

// ---------------------------------------------------------------- reads

/** The guide's table of contents: step and section titles, no contents. */
export const useGuideOutline = (postId: string, enabled = true) =>
  useQuery({
    queryKey: guideKeys.outline(postId),
    queryFn: ({ signal }) =>
      apiRequest<{ steps: GuideStepOutline[] }>(stepsPath(postId), { signal }).then(
        (data) => data.steps,
      ),
    enabled: enabled && postId !== "",
  });

/** One step with its description and every section. */
export const useGuideStep = (postId: string, stepId: string | null) =>
  useQuery({
    queryKey: guideKeys.step(postId, stepId ?? ""),
    queryFn: ({ signal }) =>
      apiRequest<{ step: GuideStep }>(stepPath(postId, stepId ?? ""), { signal }).then(
        (data) => data.step,
      ),
    enabled: postId !== "" && stepId !== null && stepId !== "",
  });

// ---------------------------------------------------------------- writes

/** Put the API's answer in the cache. Other steps' positions may have moved, so their
 *  cached copies are marked stale (they refetch when opened). */
const applyWrite = (queryClient: QueryClient, postId: string, data: GuideWriteResponse) => {
  queryClient.setQueryData(guideKeys.outline(postId), data.steps);
  if (data.step) queryClient.setQueryData(guideKeys.step(postId, data.step.id), data.step);
  queryClient.invalidateQueries({
    queryKey: guideKeys.all(postId),
    predicate: (query) => {
      const [, , kind, stepId] = query.queryKey;
      return kind === "step" && stepId !== data.step?.id;
    },
  });
};

export type StepFields = {
  title: string;
  /** HTML from the editor. */
  description: string;
  /** 1-based. */
  position: number;
};

export const useCreateStep = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fields: StepFields) =>
      apiRequest<GuideWriteResponse>(stepsPath(postId), { method: "POST", json: fields }),
    onSuccess: (data) => applyWrite(queryClient, postId, data),
  });
};

export const useUpdateStep = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stepId, fields }: { stepId: string; fields: StepFields }) =>
      apiRequest<GuideWriteResponse>(stepPath(postId, stepId), { method: "PATCH", json: fields }),
    onSuccess: (data) => applyWrite(queryClient, postId, data),
  });
};

export const useDeleteStep = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stepId: string) =>
      apiRequest<GuideWriteResponse>(stepPath(postId, stepId), { method: "DELETE" }),
    onSuccess: (data, stepId) => {
      queryClient.removeQueries({ queryKey: guideKeys.step(postId, stepId) });
      applyWrite(queryClient, postId, data);
    },
  });
};

export type SectionFields = {
  /** "" = no title. */
  title: string;
  /** HTML from the editor. */
  content: string;
  /** "" = no video. YouTube links only. */
  videoUrl: string;
  /** 1-based. */
  position: number;
  /** A new image, or null to keep (or not add) one. */
  image: File | null;
  /** Edit only: remove the current image. */
  removeImage: boolean;
};

const sectionFormData = (fields: SectionFields, forEdit: boolean) => {
  const formData = new FormData();
  formData.append("title", fields.title.trim());
  formData.append("content", fields.content);
  formData.append("videoUrl", fields.videoUrl.trim());
  formData.append("position", String(fields.position));
  if (forEdit && fields.removeImage && fields.image === null) formData.append("removeImage", "true");
  if (fields.image !== null) formData.append("image", fields.image);
  return formData;
};

export const useCreateSection = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stepId, fields }: { stepId: string; fields: SectionFields }) =>
      apiRequest<GuideWriteResponse>(`${stepPath(postId, stepId)}/sections`, {
        method: "POST",
        formData: sectionFormData(fields, false),
      }),
    onSuccess: (data) => applyWrite(queryClient, postId, data),
  });
};

export const useUpdateSection = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      stepId,
      sectionId,
      fields,
    }: {
      stepId: string;
      sectionId: string;
      fields: SectionFields;
    }) =>
      apiRequest<GuideWriteResponse>(
        `${stepPath(postId, stepId)}/sections/${encodeURIComponent(sectionId)}`,
        { method: "PATCH", formData: sectionFormData(fields, true) },
      ),
    onSuccess: (data) => applyWrite(queryClient, postId, data),
  });
};

export const useDeleteSection = (postId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stepId, sectionId }: { stepId: string; sectionId: string }) =>
      apiRequest<GuideWriteResponse>(
        `${stepPath(postId, stepId)}/sections/${encodeURIComponent(sectionId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (data) => applyWrite(queryClient, postId, data),
  });
};

/** youtube.com/watch?v=ID, /shorts/ID, /embed/ID and youtu.be/ID, as the API accepts them. */
export const YOUTUBE_VIDEO_URL_PATTERN =
  /^https:\/\/((www\.|m\.)?youtube\.com\/(watch\?([^#\s]*&)?v=[A-Za-z0-9_-]{11}|shorts\/[A-Za-z0-9_-]{11}|embed\/[A-Za-z0-9_-]{11})|youtu\.be\/[A-Za-z0-9_-]{11})([?&#][^\s]*)?$/;

/** The embeddable URL of a YouTube link, or null. */
export const getYouTubeEmbedUrl = (url: string | null): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    let id: string | null = null;
    if (parsed.hostname === "youtu.be") id = parsed.pathname.slice(1);
    else if (parsed.pathname.startsWith("/shorts/")) id = parsed.pathname.slice("/shorts/".length);
    else if (parsed.pathname.startsWith("/embed/")) id = parsed.pathname.slice("/embed/".length);
    else id = parsed.searchParams.get("v");
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id.slice(0, 11))) return null;
    return `https://www.youtube-nocookie.com/embed/${id.slice(0, 11)}`;
  } catch {
    return null;
  }
};
