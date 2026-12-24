// src/lib/features/email/emailQueries.ts
//
// Email preferences (GET/PATCH /email/preferences) and the unsubscribe link in emails
// (GET/POST /email/unsubscribe). Mirrors server/src/features/email/email.types.ts.
// Account and moderation emails are not topics: they are always sent.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

export const EMAIL_TOPICS = [
  "news_and_offers",
  "platform_updates",
  "opportunity_digest",
  "activity_followers",
  "activity_post_likes",
  "activity_post_comments",
  "activity_post_saves",
  "activity_comment_replies",
  "activity_comment_likes",
  "activity_mentions",
  "activity_unread_messages",
] as const;
export type EmailTopic = (typeof EMAIL_TOPICS)[number];

export const ACTIVITY_TOPICS: EmailTopic[] = [
  "activity_followers",
  "activity_post_comments",
  "activity_comment_replies",
  "activity_mentions",
  "activity_post_likes",
  "activity_comment_likes",
  "activity_post_saves",
  "activity_unread_messages",
];

/** What each switch says on the Settings page. */
export const EMAIL_TOPIC_TEXT: Record<EmailTopic, { label: string; description: string }> = {
  news_and_offers: {
    label: "News and offers",
    description: "Events, community news and offers from Far Farm Land.",
  },
  platform_updates: {
    label: "Platform updates",
    description: "New versions and features, when we publish them.",
  },
  opportunity_digest: {
    label: "Opportunity alerts",
    description: "One email a day with the new jobs and contracts.",
  },
  activity_followers: { label: "New followers", description: "Someone followed you." },
  activity_post_comments: { label: "Comments on your posts", description: "Someone commented on your post." },
  activity_comment_replies: { label: "Replies to your comments", description: "Someone replied to your comment." },
  activity_mentions: { label: "Mentions", description: "Someone mentioned you in a comment." },
  activity_unread_messages: {
    label: "Unread chat messages",
    description: "Direct messages and room mentions you haven't read yet (never from muted chats).",
  },
  activity_post_likes: { label: "Likes on your posts", description: "Someone liked your post." },
  activity_comment_likes: { label: "Likes on your comments", description: "Someone liked your comment." },
  activity_post_saves: { label: "Saves of your posts", description: "How many times your posts were saved." },
};

/** What an unsubscribe link is for (server OUTBOX_TOPIC_LABELS). */
export type UnsubscribeTopic = "news_and_offers" | "platform_updates" | "opportunity_digest" | "activity";
export const UNSUBSCRIBE_TOPIC_LABELS: Record<UnsubscribeTopic, string> = {
  news_and_offers: "News and offers",
  platform_updates: "Platform updates",
  opportunity_digest: "Opportunity alerts",
  activity: "activity emails (likes, comments, followers…)",
};

export const OPPORTUNITY_EMPLOYMENT_TYPES = [
  { value: "FULL_TIME", label: "Full time" },
  { value: "PART_TIME", label: "Part time" },
  { value: "CONTRACT", label: "Contract" },
  { value: "INTERNSHIP", label: "Internship" },
  { value: "SEASONAL", label: "Seasonal" },
  { value: "VOLUNTEER", label: "Volunteer" },
] as const;
export const OPPORTUNITY_WORK_MODES = [
  { value: "ON_SITE", label: "On site" },
  { value: "HYBRID", label: "Hybrid" },
  { value: "REMOTE", label: "Remote" },
] as const;

export type EmailTopicState = { subscribed: boolean; changedAt: string | null };

export type EmailPreferences = {
  emailVerified: boolean;
  topics: Record<EmailTopic, EmailTopicState>;
  /** Empty = every type / every mode. */
  opportunityFilters: { employmentTypes: string[]; workModes: string[] };
};

export type UpdateEmailPreferencesBody = {
  topics?: Partial<Record<EmailTopic, boolean>>;
  opportunityFilters?: { employmentTypes: string[]; workModes: string[] };
};

export const emailKeys = {
  preferences: ["email", "preferences"] as const,
  unsubscribe: (token: string) => ["email", "unsubscribe", token] as const,
};

export const useEmailPreferences = (enabled: boolean) =>
  useQuery({
    queryKey: emailKeys.preferences,
    queryFn: async ({ signal }) => {
      const data = await apiRequest<{ preferences: EmailPreferences }>("/email/preferences", {
        signal,
      });
      return data.preferences;
    },
    enabled,
  });

export const useUpdateEmailPreferences = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateEmailPreferencesBody) =>
      apiRequest<{ preferences: EmailPreferences }>("/email/preferences", {
        method: "PATCH",
        json: body,
      }),
    // Optimistic: the switch moves at once and rolls back if the API refuses.
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey: emailKeys.preferences });
      const previous = queryClient.getQueryData<EmailPreferences>(emailKeys.preferences);
      if (previous) {
        const topics = { ...previous.topics };
        for (const topic of EMAIL_TOPICS) {
          const value = body.topics?.[topic];
          if (value !== undefined) {
            topics[topic] = { ...topics[topic], subscribed: value };
          }
        }
        queryClient.setQueryData<EmailPreferences>(emailKeys.preferences, {
          ...previous,
          topics,
          opportunityFilters: body.opportunityFilters ?? previous.opportunityFilters,
        });
      }
      return { previous };
    },
    onError: (_error, _body, context) => {
      if (context?.previous) {
        queryClient.setQueryData(emailKeys.preferences, context.previous);
      }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(emailKeys.preferences, data.preferences);
    },
  });
};

export type UnsubscribeInfo = {
  topic: UnsubscribeTopic;
  /** Masked, e.g. "h****@example.com". */
  email: string;
  subscribed: boolean;
};

/** GET only reads: link scanners in mail apps open links, so nothing changes until the button. */
export const useUnsubscribeInfo = (token: string) =>
  useQuery({
    queryKey: emailKeys.unsubscribe(token),
    queryFn: async ({ signal }) => {
      const data = await apiRequest<{ unsubscribe: UnsubscribeInfo }>(
        `/email/unsubscribe?token=${encodeURIComponent(token)}`,
        { signal },
      );
      return data.unsubscribe;
    },
    enabled: token !== "",
    retry: false,
    refetchOnWindowFocus: false,
  });

export const useUnsubscribe = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiRequest<{ unsubscribed: { topic: UnsubscribeTopic } }>("/email/unsubscribe", {
        method: "POST",
        json: { token },
      }),
    onSuccess: (_data, token) => {
      queryClient.setQueryData<UnsubscribeInfo>(emailKeys.unsubscribe(token), (old) =>
        old ? { ...old, subscribed: false } : old,
      );
      // If the same browser is logged in, the Settings page must show it off too.
      queryClient.invalidateQueries({ queryKey: emailKeys.preferences });
    },
  });
};
