//src/components/pages/settings/EmailSettingsForm.tsx
"use client";

import Link from "next/link";
import toast from "react-hot-toast";

import { useMe } from "@/lib/features/auth/authQueries";
import {
  ACTIVITY_TOPICS,
  EMAIL_TOPIC_TEXT,
  OPPORTUNITY_EMPLOYMENT_TYPES,
  OPPORTUNITY_WORK_MODES,
  useEmailPreferences,
  useUpdateEmailPreferences,
  type EmailPreferences,
  type EmailTopic,
  type UpdateEmailPreferencesBody,
} from "@/lib/features/email/emailQueries";
import { getErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";

import AuthRequiredCard from "@/components/shared/AuthRequiredCard";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

function TopicSwitch({
  topic,
  preferences,
  disabled,
  onChange,
}: {
  topic: EmailTopic;
  preferences: EmailPreferences;
  disabled: boolean;
  onChange: (topic: EmailTopic, value: boolean) => void;
}) {
  const on = preferences.topics[topic].subscribed;
  const text = EMAIL_TOPIC_TEXT[topic];
  // Turning ON needs a verified email; turning OFF always works.
  const cannotTurnOn = !on && !preferences.emailVerified;
  return (
    <div className="flex flex-row items-center justify-between gap-4 border p-4 shadow-sm bg-background/50">
      <div className="space-y-0.5">
        <Label htmlFor={`email-${topic}`}>{text.label}</Label>
        <p className="text-sm text-muted-foreground">{text.description}</p>
      </div>
      <Switch
        id={`email-${topic}`}
        checked={on}
        onCheckedChange={(value) => onChange(topic, value)}
        disabled={disabled || cannotTurnOn}
      />
    </div>
  );
}

function FilterChips({
  title,
  options,
  selected,
  disabled,
  onToggle,
}: {
  title: string;
  options: readonly { value: string; label: string }[];
  selected: string[];
  disabled: boolean;
  onToggle: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {title}{" "}
        <span className="font-normal text-muted-foreground">
          {selected.length === 0 ? "(all)" : `(${selected.length} chosen)`}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const active = selected.includes(option.value);
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onToggle(option.value)}
              className={cn(
                "border px-3 py-1 text-xs transition-colors disabled:opacity-50",
                active ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function EmailSettingsForm() {
  const { data: me } = useMe();
  const preferences = useEmailPreferences(Boolean(me));
  const updatePreferences = useUpdateEmailPreferences();

  const save = (body: UpdateEmailPreferencesBody) => {
    updatePreferences.mutate(body, {
      onSuccess: () => toast.success("Email settings saved.", { id: "email-settings" }),
      onError: (err) =>
        toast.error(getErrorMessage(err, "We couldn't save your email settings. Please try again."), {
          id: "email-settings",
        }),
    });
  };

  const onTopicChange = (topic: EmailTopic, value: boolean) => {
    save({ topics: { [topic]: value } });
  };

  if (!me) {
    return (
      <AuthRequiredCard
        title="Account settings"
        actionText="to manage your email preferences"
        callbackUrl="/settings"
      />
    );
  }

  if (preferences.isPending) {
    return (
      <Card className="border border-double shadow-none bg-transparent">
        <div className="space-y-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      </Card>
    );
  }

  if (preferences.isError || !preferences.data) {
    return (
      <Card className="border bg-card">
        <CardContent className="p-6 text-sm text-muted-foreground">
          {getErrorMessage(preferences.error, "We couldn't load your email settings.")}
        </CardContent>
      </Card>
    );
  }

  const data = preferences.data;
  const busy = updatePreferences.isPending;
  const filters = data.opportunityFilters;

  const toggleFilter = (kind: "employmentTypes" | "workModes", value: string) => {
    const current = filters[kind];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    save({ opportunityFilters: { ...filters, [kind]: next } });
  };

  return (
    <div className="space-y-6">
      {!data.emailVerified && (
        <p className="border border-dashed p-4 text-sm text-muted-foreground">
          Please{" "}
          <Link href="/verify-email" className="underline text-primary">
            verify your email
          </Link>{" "}
          to turn emails on. You can always turn them off.
        </p>
      )}

      <Card className="border bg-card">
        <CardHeader>
          <CardTitle className="text-xl font-bold">Announcements</CardTitle>
          <CardDescription>News from the Far Farm Land team. On by default; turn them off any time.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 border p-3">
          <TopicSwitch topic="news_and_offers" preferences={data} disabled={busy} onChange={onTopicChange} />
          <TopicSwitch topic="platform_updates" preferences={data} disabled={busy} onChange={onTopicChange} />
        </CardContent>
      </Card>

      <Card className="border bg-card">
        <CardHeader>
          <CardTitle className="text-xl font-bold">Opportunity alerts</CardTitle>
          <CardDescription>A daily email with the opportunities posted since the last one.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 border p-3">
          <TopicSwitch topic="opportunity_digest" preferences={data} disabled={busy} onChange={onTopicChange} />
          {data.topics.opportunity_digest.subscribed && (
            <div className="space-y-4 border p-4 bg-background/50">
              <p className="text-sm text-muted-foreground">
                Only send the ones that match. Choose nothing to get them all.
              </p>
              <FilterChips
                title="Job types"
                options={OPPORTUNITY_EMPLOYMENT_TYPES}
                selected={filters.employmentTypes}
                disabled={busy}
                onToggle={(value) => toggleFilter("employmentTypes", value)}
              />
              <FilterChips
                title="Work modes"
                options={OPPORTUNITY_WORK_MODES}
                selected={filters.workModes}
                disabled={busy}
                onToggle={(value) => toggleFilter("workModes", value)}
              />
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border bg-card">
        <CardHeader>
          <CardTitle className="text-xl font-bold">Activity on your posts and comments</CardTitle>
          <CardDescription>
            Everything you keep on arrives together in one email a day, only when something
            happened.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 border p-3">
          {ACTIVITY_TOPICS.map((topic) => (
            <TopicSwitch key={topic} topic={topic} preferences={data} disabled={busy} onChange={onTopicChange} />
          ))}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Emails about your account (sign-in codes, password resets, security alerts) and about
        moderation decisions are always sent: they can&apos;t be turned off.
      </p>
    </div>
  );
}
