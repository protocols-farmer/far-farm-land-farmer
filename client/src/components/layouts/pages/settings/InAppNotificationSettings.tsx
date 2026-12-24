//src/components/layouts/pages/settings/InAppNotificationSettings.tsx
"use client";

import toast from "react-hot-toast";
import { useMe } from "@/lib/features/auth/authQueries";
import {
  ACTIVITY_NOTIFICATION_TYPES,
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  type ActivityNotificationType,
} from "@/lib/features/notifications/notificationsQueries";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const TYPE_TEXT: Record<ActivityNotificationType, { label: string; description: string }> = {
  NEW_FOLLOWER: { label: "New followers", description: "Someone started following you." },
  POST_LIKE: { label: "Likes on your posts", description: "Someone liked one of your posts." },
  POST_SAVE: { label: "Saves of your posts", description: "Someone saved one of your posts." },
  POST_COMMENT: { label: "Comments on your posts", description: "Someone commented on one of your posts." },
  COMMENT_REPLY: { label: "Replies to your comments", description: "Someone answered one of your comments." },
  COMMENT_MENTION: { label: "Mentions", description: "Someone wrote your @username in a comment." },
  COMMENT_LIKE: { label: "Likes on your comments", description: "Someone liked one of your comments." },
};

// The bell's switches. Saved one at a time; the switch flips at once (optimistic).
export default function InAppNotificationSettings() {
  const { data: me } = useMe();
  const { data, isLoading, isError } = useNotificationPreferences(Boolean(me));
  const { mutateAsync: updatePreferences } = useUpdateNotificationPreferences();

  if (!me) return null;

  const onChange = async (type: ActivityNotificationType, value: boolean) => {
    try {
      await updatePreferences({ [type]: value });
      toast.success("Notification settings saved.", { id: "notification-settings" });
    } catch {
      toast.error("We couldn't save your notification settings. Please try again.", {
        id: "notification-settings",
      });
    }
  };

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">Notifications on the website</CardTitle>
        <CardDescription>
          What shows up under the bell. Moderation decisions about your things always do.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 border p-3">
        {isLoading ? (
          [1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)
        ) : isError || !data ? (
          <p className="p-3 text-sm text-muted-foreground">We couldn&apos;t load your notification settings.</p>
        ) : (
          ACTIVITY_NOTIFICATION_TYPES.map((type) => (
            <div
              key={type}
              className="flex flex-row items-center justify-between gap-4 border p-4 shadow-sm bg-background/50"
            >
              <div className="space-y-0.5">
                <Label htmlFor={`in-app-${type}`}>{TYPE_TEXT[type].label}</Label>
                <p className="text-sm text-muted-foreground">{TYPE_TEXT[type].description}</p>
              </div>
              <Switch
                id={`in-app-${type}`}
                checked={data.data[type]}
                onCheckedChange={(value) => onChange(type, value)}
              />
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
