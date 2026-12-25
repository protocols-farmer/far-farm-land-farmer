//src/components/pages/admin/settings/Settings.tsx
//
// Admin > Settings: the site-wide switches (GET / PATCH /admin/settings).
// - Maintenance: the site turns read-only for members, with a banner. Super admins only.
// - Registrations: open or closed (email and Google/GitHub sign-ups). Super admins only.
// - Announcement: one banner for everyone. Any admin.
// Each card saves on its own, so a change to one never sends the others.
"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { formatDistanceToNow } from "date-fns";
import toast from "react-hot-toast";
import { Loader2, Save } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import FieldCounter from "@/components/shared/FieldCounter";
import { DateTimePicker } from "@/components/shared/DatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMe } from "@/lib/features/auth/authQueries";
import {
  ADMIN_ROLES,
  ANNOUNCEMENT_TONES,
  SITE_LIMITS as L,
  useAdminSiteSettings,
  useUpdateSiteSettings,
  type AdminSiteSettings,
} from "@/lib/features/site/siteQueries";
import {
  announcementFormSchema,
  maintenanceFormSchema,
  registrationsFormSchema,
  type AnnouncementFormValues,
  type MaintenanceFormValues,
  type RegistrationsFormValues,
} from "@/lib/features/site/siteSchema";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { cn, formatLabel } from "@/lib/utils";

/** An ISO time as a datetime-local value in the admin's own time zone. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export default function AdminSettingsPage() {
  const { data: me, isLoading: meLoading } = useMe();
  const isAdmin = Boolean(me && ADMIN_ROLES.includes(me.role));
  const { data: settings, isLoading, isError, error, refetch } = useAdminSiteSettings(isAdmin);

  if (meLoading || (isAdmin && isLoading)) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-64 w-full" />
      </Page>
    );
  }

  if (!me || !isAdmin) {
    return (
      <Page width="narrow">
        <EmptyState
          title="You can't open the settings"
          description={me ? "Only admins can change the site settings." : "Log in to continue."}
          action={
            <Button asChild variant="outline">
              <Link href={me ? "/" : "/login"}>{me ? "Back home" : "Log in"}</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  if (isError || !settings) {
    return (
      <Page width="narrow">
        <EmptyState
          title="We couldn't load the settings"
          description={getErrorMessage(error)}
          action={
            <Button variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          }
        />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        title="Site settings"
        description={
          settings.updatedBy
            ? `Last changed by @${settings.updatedBy.username}, ${formatDistanceToNow(new Date(settings.updatedAt), { addSuffix: true })}. Every change is in the moderation log.`
            : "Site-wide switches. Every change is in the moderation log."
        }
      />
      <MaintenanceCard settings={settings} />
      <RegistrationsCard settings={settings} />
      <AnnouncementCard settings={settings} />
    </Page>
  );
}

// ---------------------------------------------------------------- maintenance

function MaintenanceCard({ settings }: { settings: AdminSiteSettings }) {
  const updateSettings = useUpdateSiteSettings();
  const canChange = settings.viewerCan.changeMaintenance;

  const { register, handleSubmit, control, reset, formState: { errors, isDirty } } =
    useForm<MaintenanceFormValues>({
      resolver: zodResolver(maintenanceFormSchema),
      defaultValues: { enabled: settings.maintenance.enabled, message: settings.maintenance.message ?? "" },
    });

  useEffect(() => {
    reset({ enabled: settings.maintenance.enabled, message: settings.maintenance.message ?? "" });
  }, [settings.maintenance.enabled, settings.maintenance.message, reset]);

  const enabled = useWatch({ control, name: "enabled" });
  const message = useWatch({ control, name: "message" }) ?? "";

  const onSave = async (values: MaintenanceFormValues) => {
    try {
      await updateSettings.mutateAsync({ maintenanceEnabled: values.enabled, maintenanceMessage: values.message });
      if (values.enabled !== settings.maintenance.enabled) {
        toast.success(values.enabled ? "Maintenance is on: members can only look around." : "Maintenance is off.");
      } else {
        toast.success("Settings saved.");
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't save the settings."));
    }
  };

  let saveLabel = "Save changes";
  if (enabled && !settings.maintenance.enabled) saveLabel = "Turn on maintenance";
  if (!enabled && settings.maintenance.enabled) saveLabel = "Turn off maintenance";

  return (
    <Card
      className={cn(
        "transition-colors duration-300",
        settings.maintenance.enabled ? "border-destructive/50 bg-destructive/5" : "bg-card",
      )}
    >
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>Maintenance mode</CardTitle>
            <CardDescription>
              The site turns read-only for members: they can look around and log in, but
              can&apos;t post, comment, like or change anything. Admins can still use
              everything. A banner tells everyone.
              {settings.maintenance.enabled && settings.maintenance.startedAt
                ? ` On since ${formatDistanceToNow(new Date(settings.maintenance.startedAt), { addSuffix: true })}.`
                : ""}
            </CardDescription>
          </div>
          <Controller
            control={control}
            name="enabled"
            render={({ field }) => (
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={!canChange}
                aria-label="Maintenance mode"
                className="data-[state=checked]:bg-destructive"
              />
            )}
          />
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSave)} className="space-y-6">
          {!canChange && (
            <Alert>
              <AlertDescription>Only a super admin can switch maintenance.</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="maintenanceMessage">
                Message in the banner <span className="text-xs font-normal text-muted-foreground">(optional)</span>
              </Label>
              <FieldCounter count={message.length} max={L.maintenanceMessageMax} />
            </div>
            <Input
              id="maintenanceMessage"
              placeholder="e.g. Upgrading the database, back by noon."
              {...register("message")}
              disabled={!canChange}
              className={cn(errors.message && "border-destructive focus-visible:ring-destructive")}
            />
            {errors.message ? (
              <p className="text-xs text-destructive font-medium">{errors.message.message}</p>
            ) : (
              <p className="text-xs text-muted-foreground">Shown under the maintenance notice. Leave it empty for none.</p>
            )}
          </div>

          {canChange && (
            <Button
              type="submit"
              disabled={updateSettings.isPending || !isDirty}
              variant={enabled ? "destructive" : "default"}
              className="min-w-35 font-bold"
            >
              {updateSettings.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {updateSettings.isPending ? "Saving..." : saveLabel}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- registrations

function RegistrationsCard({ settings }: { settings: AdminSiteSettings }) {
  const updateSettings = useUpdateSiteSettings();
  const canChange = settings.viewerCan.changeRegistrations;

  const { register, handleSubmit, control, reset, formState: { errors, isDirty } } =
    useForm<RegistrationsFormValues>({
      resolver: zodResolver(registrationsFormSchema),
      defaultValues: {
        open: settings.registrations.open,
        closedMessage: settings.registrations.closedMessage ?? "",
      },
    });

  useEffect(() => {
    reset({ open: settings.registrations.open, closedMessage: settings.registrations.closedMessage ?? "" });
  }, [settings.registrations.open, settings.registrations.closedMessage, reset]);

  const open = useWatch({ control, name: "open" });
  const closedMessage = useWatch({ control, name: "closedMessage" }) ?? "";

  const onSave = async (values: RegistrationsFormValues) => {
    try {
      await updateSettings.mutateAsync({
        registrationsOpen: values.open,
        registrationsClosedMessage: values.closedMessage,
      });
      if (values.open !== settings.registrations.open) {
        toast.success(values.open ? "Sign-ups are open." : "Sign-ups are closed.");
      } else {
        toast.success("Settings saved.");
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't save the settings."));
    }
  };

  return (
    <Card className={cn("transition-colors duration-300", !settings.registrations.open && "border-orange-500/50")}>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>New accounts</CardTitle>
            <CardDescription>
              {open
                ? "Anyone can create an account, with email or Google/GitHub."
                : "No new accounts: the sign-up page shows your message instead. Members still log in as usual."}
            </CardDescription>
          </div>
          <Controller
            control={control}
            name="open"
            render={({ field }) => (
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={!canChange}
                aria-label="Sign-ups open"
              />
            )}
          />
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSave)} className="space-y-6">
          {!canChange && (
            <Alert>
              <AlertDescription>Only a super admin can open or close sign-ups.</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="closedMessage" className={cn(open && "opacity-50")}>
                Message while closed <span className="text-xs font-normal text-muted-foreground">(optional)</span>
              </Label>
              <FieldCounter count={closedMessage.length} max={L.registrationsClosedMessageMax} />
            </div>
            <Input
              id="closedMessage"
              placeholder="e.g. Sign-ups reopen in January."
              {...register("closedMessage")}
              disabled={!canChange}
              className={cn(errors.closedMessage && "border-destructive focus-visible:ring-destructive")}
            />
            {errors.closedMessage && (
              <p className="text-xs text-destructive font-medium">{errors.closedMessage.message}</p>
            )}
          </div>

          {canChange && (
            <Button type="submit" disabled={updateSettings.isPending || !isDirty} className="min-w-35 font-bold">
              {updateSettings.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {updateSettings.isPending ? "Saving..." : "Save changes"}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- announcement

function AnnouncementCard({ settings }: { settings: AdminSiteSettings }) {
  const updateSettings = useUpdateSiteSettings();
  const takeDown = useUpdateSiteSettings();
  const [formError, setFormError] = useState<string | null>(null);
  const current = settings.announcement;

  const valuesFromSettings = (): AnnouncementFormValues => ({
    message: current?.message ?? "",
    tone: current?.tone ?? "info",
    linkUrl: current?.link?.url ?? "",
    linkLabel: current?.link?.label ?? "",
    endsAt: toLocalInput(current?.endsAt ?? null),
  });

  const { register, handleSubmit, control, reset, formState: { errors, isDirty } } =
    useForm<AnnouncementFormValues>({
      resolver: zodResolver(announcementFormSchema),
      defaultValues: valuesFromSettings(),
    });

  useEffect(() => {
    reset(valuesFromSettings());
    // valuesFromSettings only reads `current`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.publishedAt, current?.endsAt, reset]);

  const message = useWatch({ control, name: "message" }) ?? "";
  const linkLabel = useWatch({ control, name: "linkLabel" }) ?? "";

  const onPublish = async (values: AnnouncementFormValues) => {
    setFormError(null);
    try {
      await updateSettings.mutateAsync({
        announcement: {
          message: values.message,
          tone: values.tone,
          linkUrl: values.linkUrl === "" ? null : values.linkUrl,
          linkLabel: values.linkLabel === "" ? null : values.linkLabel,
          endsAt: values.endsAt === "" ? null : new Date(values.endsAt).toISOString(),
        },
      });
      toast.success("The announcement is up.");
    } catch (err) {
      const fieldMessage = isApiError(err) ? err.fields.announcement?.[0] : undefined;
      setFormError(fieldMessage ?? getErrorMessage(err, "We couldn't put the announcement up."));
    }
  };

  const onTakeDown = async () => {
    setFormError(null);
    try {
      await takeDown.mutateAsync({ announcement: null });
      toast.success("The announcement was taken down.");
    } catch (err) {
      setFormError(getErrorMessage(err, "We couldn't take the announcement down."));
    }
  };

  let status = "No announcement right now.";
  if (current && current.live) {
    status = `Showing since ${formatDistanceToNow(new Date(current.publishedAt), { addSuffix: true })}${current.endsAt ? `, until ${new Date(current.endsAt).toLocaleString()}` : ", until taken down"}.`;
  } else if (current) {
    status = "Ended: it no longer shows. Publish it again with a new end, or take it down.";
  }

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle>Announcement</CardTitle>
        <CardDescription>
          A banner at the top of every page, for everyone. Visitors can close it; a new
          announcement shows again. {status}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onPublish)} className="space-y-5" noValidate>
          {formError && (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="announcementMessage">Text</Label>
              <FieldCounter count={message.length} max={L.announcementMessageMax} />
            </div>
            <Input
              id="announcementMessage"
              placeholder="e.g. The marketplace opens on Monday!"
              {...register("message")}
              className={cn(errors.message && "border-destructive focus-visible:ring-destructive")}
            />
            {errors.message && <p className="text-xs text-destructive font-medium">{errors.message.message}</p>}
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="announcementTone">Style</Label>
              <Controller
                control={control}
                name="tone"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="announcementTone">
                      <SelectValue placeholder="Choose..." />
                    </SelectTrigger>
                    <SelectContent>
                      {ANNOUNCEMENT_TONES.map((tone) => (
                        <SelectItem key={tone} value={tone}>
                          {formatLabel(tone)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="announcementEndsAt">
                Ends <span className="text-xs font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Controller
                control={control}
                name="endsAt"
                render={({ field }) => (
                  <DateTimePicker
                    id="announcementEndsAt"
                    value={field.value ?? ""}
                    onChange={field.onChange}
                    placeholder="No end time"
                    clearable
                    aria-invalid={Boolean(errors.endsAt)}
                  />
                )}
              />
              {errors.endsAt && <p className="text-xs text-destructive font-medium">{errors.endsAt.message}</p>}
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="announcementLinkUrl">
                Link <span className="text-xs font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="announcementLinkUrl"
                type="url"
                placeholder="https://"
                {...register("linkUrl")}
                className={cn(errors.linkUrl && "border-destructive focus-visible:ring-destructive")}
              />
              {errors.linkUrl && <p className="text-xs text-destructive font-medium">{errors.linkUrl.message}</p>}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="announcementLinkLabel">Link text</Label>
                <FieldCounter count={linkLabel.length} max={L.announcementLinkLabelMax} />
              </div>
              <Input
                id="announcementLinkLabel"
                placeholder="e.g. Read more"
                {...register("linkLabel")}
                className={cn(errors.linkLabel && "border-destructive focus-visible:ring-destructive")}
              />
              {errors.linkLabel && <p className="text-xs text-destructive font-medium">{errors.linkLabel.message}</p>}
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              disabled={updateSettings.isPending || (current !== null && current.live && !isDirty)}
              className="min-w-35 font-bold"
            >
              {updateSettings.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {updateSettings.isPending ? "Publishing..." : current ? "Publish changes" : "Publish"}
            </Button>
            {current && (
              <Button type="button" variant="outline" onClick={onTakeDown} disabled={takeDown.isPending}>
                {takeDown.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Take down
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
