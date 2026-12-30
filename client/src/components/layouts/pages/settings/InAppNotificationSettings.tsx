//src/components/layouts/pages/settings/InAppNotificationSettings.tsx
"use client";

import toast from "react-hot-toast";
import { useMe } from "@/lib/features/auth/authQueries";
import {
  ACTIVITY_NOTIFICATION_TYPES,
  LEARN_NOTIFICATION_TYPES,
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  type PreferenceNotificationType,
} from "@/lib/features/notifications/notificationsQueries";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const TYPE_TEXT: Record<PreferenceNotificationType, { label: string; description: string }> = {
  NEW_FOLLOWER: { label: "New followers", description: "Someone started following you." },
  POST_LIKE: { label: "Likes on your posts", description: "Someone liked one of your posts." },
  POST_SAVE: { label: "Saves of your posts", description: "Someone saved one of your posts." },
  POST_COMMENT: { label: "Comments on your posts", description: "Someone commented on one of your posts." },
  COMMENT_REPLY: { label: "Replies to your comments", description: "Someone answered one of your comments." },
  COMMENT_MENTION: { label: "Mentions", description: "Someone wrote your @username in a comment." },
  COMMENT_LIKE: { label: "Likes on your comments", description: "Someone liked one of your comments." },
  LEARN_CLASS_INVITE: { label: "Class invites", description: "Someone invited you to join a class." },
  LEARN_CLASS_JOIN_REQUEST: { label: "Class join requests", description: "Someone requested to join a class you own." },
  LEARN_CLASS_REQUEST_APPROVED: { label: "Join request approved", description: "A class owner approved your request to join." },
  LEARN_CLASS_REQUEST_DECLINED: { label: "Join request declined", description: "A class owner declined your request to join." },
  LEARN_CLASS_MEMBER_JOINED: { label: "Member joined your class", description: "Someone accepted your invite or joined via your link." },
  LEARN_CLASS_INVITE_DECLINED: { label: "Class invite declined", description: "Someone declined an invite you sent to your class." },
  LEARN_CLASS_MEMBER_LEFT: { label: "Member left your class", description: "A member left a class you own." },
  LEARN_CLASS_MEMBER_KICKED: { label: "Removed from a class", description: "A class owner removed you from a class." },
  LEARN_CLASS_MEMBER_BANNED: { label: "Banned from a class", description: "A class owner banned you from a class." },
  LEARN_CLASS_MEMBER_UNBANNED: { label: "Unbanned from a class", description: "A class owner lifted your ban from a class." },
  LEARN_HOMEWORK_PUBLISHED: { label: "New homework published", description: "A teacher published new homework in a class you joined." },
  LEARN_HOMEWORK_GRADED: { label: "Homework marks released", description: "Your teacher released your grade and feedback." },
  LEARN_HOMEWORK_APPEALED: { label: "Grade appeal submitted", description: "A student appealed a released mark in your class." },
  LEARN_HOMEWORK_APPEAL_RESOLVED: { label: "Grade appeal decision", description: "Your teacher approved or responded to your grade appeal." },
};

// The bell's switches. Saved one at a time; the switch flips at once (optimistic).
export default function InAppNotificationSettings() {
  const { data: me } = useMe();
  const { data, isLoading, isError } = useNotificationPreferences(Boolean(me));
  const { mutateAsync: updatePreferences } = useUpdateNotificationPreferences();

  if (!me) return null;

  const onChange = async (type: PreferenceNotificationType, value: boolean) => {
    try {
      await updatePreferences({ [type]: value });
      toast.success("Notification settings saved.", { id: "notification-settings" });
    } catch {
      toast.error("We couldn't save your notification settings. Please try again.", {
        id: "notification-settings",
      });
    }
  };

  const renderToggleRow = (type: PreferenceNotificationType) => (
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
        checked={data?.data[type] ?? true}
        onCheckedChange={(value) => onChange(type, value)}
      />
    </div>
  );

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">Notifications on the website</CardTitle>
        <CardDescription>
          What shows up under the bell. Moderation decisions about your account always do.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 border p-4">
        {isLoading ? (
          <div className="grid gap-4">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : isError || !data ? (
          <p className="p-3 text-sm text-muted-foreground">We couldn&apos;t load your notification settings.</p>
        ) : (
          <>
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-muted-foreground">Community &amp; posts</h3>
              <div className="grid gap-3">{ACTIVITY_NOTIFICATION_TYPES.map(renderToggleRow)}</div>
            </div>
            <div className="space-y-3 border-t pt-5">
              <h3 className="text-sm font-bold text-muted-foreground">Classes &amp; homework</h3>
              <div className="grid gap-3">{LEARN_NOTIFICATION_TYPES.map(renderToggleRow)}</div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
