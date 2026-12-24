// src/components/layouts/pages/admin/users/UserDetails.tsx
//
// Admin > Users > one user (GET /admin/users/:id): the account, what they wrote, their
// suspensions and bans (with appeals), the latest actions about them, and the actions:
//   suspend (1-365 days), ban, lift, log out everywhere: any admin, on members and
//   content creators (a super admin also on admins); change role: super admins only.
// The API answers "viewerCan" with what this admin may do, and checks again on each action.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage } from "@/lib/api/client";
import {
  ADMIN_LIMITS,
  GRANTABLE_ROLES,
  formatRole,
  formatUserStatus,
  useAdminLogOutUser,
  useAdminUser,
  useAdminUserAction,
  type AdminUserDetail,
} from "@/lib/features/admin/adminQueries";
import type { UserRole } from "@/lib/features/auth/authTypes";
import { getInitials } from "@/lib/utils";
import { PersonLink, ReasonDialog, formatDateTime, timeAgo } from "../shared/AdminBits";
import { ModerationEntry } from "../log/ModerationLog";
import { statusBadgeVariant } from "./UserManagement";

type Dialog = "suspend" | "ban" | "unban" | "logout" | "role" | null;

export default function UserDetails({ id }: { id: string }) {
  const { data: user, isLoading, isError, error, refetch } = useAdminUser(id);
  const [dialog, setDialog] = useState<Dialog>(null);

  if (isLoading) {
    return (
      <Page>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </Page>
    );
  }

  if (isError || !user) {
    return (
      <Page>
        <EmptyState
          title="We couldn't load this user"
          description={getErrorMessage(error)}
          action={
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => refetch()}>
                Try again
              </Button>
              <Button asChild variant="ghost">
                <Link href="/admin/users">All users</Link>
              </Button>
            </div>
          }
        />
      </Page>
    );
  }

  const can = user.viewerCan;
  const sanctioned = user.status === "suspended" || user.status === "banned";

  return (
    <Page>
      <PageHeader
        back={{ href: "/admin/users", label: "Users" }}
        title={
          <span className="flex items-center gap-3">
            <Avatar className="h-12 w-12">
              <AvatarImage src={user.avatarUrl ?? undefined} alt="" />
              <AvatarFallback>{getInitials(user.displayName)}</AvatarFallback>
            </Avatar>
            {user.displayName}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Link href={`/profile/${user.username}`} className="hover:underline">
              @{user.username}
            </Link>
            <span>{formatRole(user.role)}</span>
            <Badge variant={statusBadgeVariant(user.status)}>{formatUserStatus(user.status)}</Badge>
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {can.suspend && user.status !== "banned" && (
              <Button variant="outline" onClick={() => setDialog("suspend")}>
                Suspend
              </Button>
            )}
            {can.ban && user.status !== "banned" && (
              <Button variant="destructive" onClick={() => setDialog("ban")}>
                Ban
              </Button>
            )}
            {can.lift && sanctioned && (
              <Button onClick={() => setDialog("unban")}>
                {user.status === "banned" ? "Lift the ban" : "Lift the suspension"}
              </Button>
            )}
            {can.logOut && (
              <Button variant="outline" onClick={() => setDialog("logout")}>
                Log out everywhere
              </Button>
            )}
            {can.changeRole && (
              <Button variant="outline" onClick={() => setDialog("role")}>
                Change role
              </Button>
            )}
          </div>
        }
      />

      {sanctioned && (
        <div className="border border-destructive/50 bg-destructive/5 p-4 text-sm">
          <p className="font-semibold">
            {user.status === "banned"
              ? "Banned with no end date."
              : `Suspended until ${user.bannedUntil ? formatDateTime(user.bannedUntil) : "?"}.`}
          </p>
          {user.banReason && <p className="mt-1 text-muted-foreground">Reason: {user.banReason}</p>}
          <p className="mt-1 text-muted-foreground">
            Their posts and comments are hidden while this lasts.
          </p>
        </div>
      )}
      {user.status === "scheduled_deletion" && user.deleteAfter && (
        <div className="border p-4 text-sm">
          They deleted their account. It goes for good on {formatDateTime(user.deleteAfter)} unless they log in before.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Account</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">
                {user.email} {user.emailVerified ? "(verified)" : "(not verified)"}
              </dd>
              <dt className="text-muted-foreground">Sign-in</dt>
              <dd>
                {[user.hasPassword ? "password" : null, ...user.linkedProviders].filter(Boolean).join(", ") || "none"}
              </dd>
              <dt className="text-muted-foreground">Logged in on</dt>
              <dd>
                {user.activeSessions} {user.activeSessions === 1 ? "device" : "devices"}
              </dd>
              <dt className="text-muted-foreground">Last login</dt>
              <dd>{user.lastLoginAt ? timeAgo(user.lastLoginAt) : "Never"}</dd>
              <dt className="text-muted-foreground">Joined</dt>
              <dd>{formatDateTime(user.createdAt)}</dd>
              {user.title && (
                <>
                  <dt className="text-muted-foreground">Title</dt>
                  <dd>{user.title}</dd>
                </>
              )}
              {user.location && (
                <>
                  <dt className="text-muted-foreground">Location</dt>
                  <dd>{user.location}</dd>
                </>
              )}
              {user.bio && (
                <>
                  <dt className="text-muted-foreground">Bio</dt>
                  <dd className="whitespace-pre-line">{user.bio}</dd>
                </>
              )}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Activity</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Posts published</dt>
              <dd>{user.counts.postsPublished}</dd>
              <dt className="text-muted-foreground">Drafts</dt>
              <dd>{user.counts.postsDrafts}</dd>
              <dt className="text-muted-foreground">Posts removed by admins</dt>
              <dd>{user.counts.postsRemoved}</dd>
              <dt className="text-muted-foreground">Comments</dt>
              <dd>{user.counts.comments}</dd>
              <dt className="text-muted-foreground">Comments removed by admins</dt>
              <dd>{user.counts.commentsRemoved}</dd>
              <dt className="text-muted-foreground">Opportunities</dt>
              <dd>{user.counts.opportunities}</dd>
              <dt className="text-muted-foreground">Followers / following</dt>
              <dd>
                {user.counts.followers} / {user.counts.following}
              </dd>
              <dt className="text-muted-foreground">Likes given</dt>
              <dd>{user.counts.likesGiven}</dd>
              <dt className="text-muted-foreground">Open reports about their profile</dt>
              <dd>
                {user.counts.openReportsAboutThem > 0 ? (
                  <Link href={`/admin/reports/user/${user.id}`} className="font-semibold text-destructive hover:underline">
                    {user.counts.openReportsAboutThem}
                  </Link>
                ) : (
                  0
                )}
              </dd>
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Suspensions and bans</CardTitle>
        </CardHeader>
        <CardContent>
          {user.sanctions.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="divide-y">
              {user.sanctions.map((sanction) => (
                <li key={sanction.id} className="space-y-1 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{sanction.kind === "ban" ? "Ban" : "Suspension"}</span>
                    {sanction.active && <Badge variant="destructive">Now</Badge>}
                    <span className="text-muted-foreground">
                      {formatDateTime(sanction.createdAt)}
                      {sanction.endsAt && ` → ${formatDateTime(sanction.endsAt)}`} by{" "}
                    </span>
                    <PersonLink person={sanction.createdBy} />
                  </div>
                  <p className="border-l-2 pl-3">{sanction.reason}</p>
                  {sanction.liftedAt && (
                    <p className="text-muted-foreground">
                      Lifted {timeAgo(sanction.liftedAt)} by <PersonLink person={sanction.liftedBy} />
                      {sanction.liftReason && `: ${sanction.liftReason}`}
                    </p>
                  )}
                  {sanction.appeal && (
                    <Link href={`/admin/appeals/${sanction.appeal.id}`} className="text-primary hover:underline">
                      Appeal ({sanction.appeal.status}), sent {timeAgo(sanction.appeal.createdAt)}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Latest actions about them</CardTitle>
        </CardHeader>
        <CardContent>
          {user.recentActions.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="divide-y">
              {user.recentActions.map((entry) => (
                <ModerationEntry key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <UserActionDialogs user={user} dialog={dialog} setDialog={setDialog} />
    </Page>
  );
}

function UserActionDialogs({
  user,
  dialog,
  setDialog,
}: {
  user: AdminUserDetail;
  dialog: Dialog;
  setDialog: (dialog: Dialog) => void;
}) {
  const userAction = useAdminUserAction();
  const logOut = useAdminLogOutUser();
  const [days, setDays] = useState("7");
  const [role, setRole] = useState<UserRole>(
    GRANTABLE_ROLES.includes(user.role) ? user.role : "user",
  );
  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <>
      <ReasonDialog
        open={dialog === "suspend"}
        onOpenChange={onOpenChange}
        title={`Suspend @${user.username}`}
        description="They are logged out at once and can't log in until it ends. Their posts and comments are hidden meanwhile. They get an email with your reason and can appeal."
        confirmLabel="Suspend"
        destructive
        onConfirm={async (reason) => {
          const durationDays = Number(days);
          if (
            !Number.isInteger(durationDays) ||
            durationDays < ADMIN_LIMITS.suspensionMinDays ||
            durationDays > ADMIN_LIMITS.suspensionMaxDays
          ) {
            return `Please choose ${ADMIN_LIMITS.suspensionMinDays} to ${ADMIN_LIMITS.suspensionMaxDays} days.`;
          }
          await userAction.mutateAsync({ userId: user.id, action: "suspend", reason, durationDays });
          toast.success(`@${user.username} is suspended for ${durationDays} days.`);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="suspend-days">How many days</Label>
          <Input
            id="suspend-days"
            type="number"
            min={ADMIN_LIMITS.suspensionMinDays}
            max={ADMIN_LIMITS.suspensionMaxDays}
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            1 to {ADMIN_LIMITS.suspensionMaxDays} days. For longer, ban the account.
          </p>
        </div>
      </ReasonDialog>

      <ReasonDialog
        open={dialog === "ban"}
        onOpenChange={onOpenChange}
        title={`Ban @${user.username}`}
        description="With no end date. They are logged out at once, their posts and comments are hidden, and they get an email with your reason. They can appeal."
        confirmLabel="Ban"
        destructive
        onConfirm={async (reason) => {
          await userAction.mutateAsync({ userId: user.id, action: "ban", reason });
          toast.success(`@${user.username} is banned.`);
        }}
      />

      <ReasonDialog
        open={dialog === "unban"}
        onOpenChange={onOpenChange}
        title={user.status === "banned" ? "Lift the ban" : "Lift the suspension"}
        description="They can log in again at once and their content shows again. They get an email."
        confirmLabel="Lift it"
        onConfirm={async (reason) => {
          await userAction.mutateAsync({ userId: user.id, action: "unban", reason });
          toast.success(`@${user.username} can log in again.`);
        }}
      />

      <ReasonDialog
        open={dialog === "logout"}
        onOpenChange={onOpenChange}
        title={`Log @${user.username} out everywhere`}
        description="Every device they are logged in on is logged out, for example after a stolen password. They can log in again."
        confirmLabel="Log out everywhere"
        onConfirm={async (reason) => {
          const result = await logOut.mutateAsync({ userId: user.id, reason });
          toast.success(
            `Logged out of ${result.sessionsEnded} ${result.sessionsEnded === 1 ? "device" : "devices"}.`,
          );
        }}
      />

      <ReasonDialog
        open={dialog === "role"}
        onOpenChange={onOpenChange}
        title={`Change the role of @${user.username}`}
        description={`Now: ${formatRole(user.role)}. A super admin can only be made in the database.`}
        confirmLabel="Change role"
        onConfirm={async (reason) => {
          await userAction.mutateAsync({ userId: user.id, action: "role", reason, role });
          toast.success(`@${user.username} is now ${formatRole(role)}.`);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="new-role">New role</Label>
          <Select value={role} onValueChange={(value) => setRole(value as UserRole)}>
            <SelectTrigger id="new-role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GRANTABLE_ROLES.map((item) => (
                <SelectItem key={item} value={item}>
                  {formatRole(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </ReasonDialog>
    </>
  );
}
