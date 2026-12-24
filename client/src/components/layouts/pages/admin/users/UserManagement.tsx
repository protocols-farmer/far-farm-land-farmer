// src/components/layouts/pages/admin/users/UserManagement.tsx
//
// Admin > Users (GET /admin/users): search and filter every account. Actions (suspend,
// ban, role, log out) are on each user's page.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDebounce } from "@/hooks/useDebounce";
import {
  ADMIN_LIMITS,
  ADMIN_USER_STATUSES,
  formatRole,
  formatUserStatus,
  useAdminUsers,
  type AdminUserStatus,
} from "@/lib/features/admin/adminQueries";
import type { UserRole } from "@/lib/features/auth/authTypes";
import { getInitials } from "@/lib/utils";
import { ListState, LoadMore, timeAgo } from "../shared/AdminBits";

const ALL = "all";
const ROLES: UserRole[] = ["user", "content_creator", "developer_admin", "developer_super_admin"];

export const statusBadgeVariant = (status: AdminUserStatus) =>
  status === "active" ? "secondary" : status === "scheduled_deletion" ? "outline" : "destructive";

export default function UserManagement() {
  const [search, setSearch] = useState("");
  const q = useDebounce(search, 350);
  const [role, setRole] = useState<UserRole | null>(null);
  const [status, setStatus] = useState<AdminUserStatus | null>(null);
  const [verified, setVerified] = useState<"true" | "false" | null>(null);
  const [sort, setSort] = useState<"newest" | "oldest">("newest");

  const list = useAdminUsers({ q, role, status, verified, sort });
  const users = list.data?.pages.flatMap((page) => page.users) ?? [];

  return (
    <Page>
      <PageHeader title="Users" description="Search by username, name or email. Open someone to suspend, ban, change their role or log them out." />

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            maxLength={ADMIN_LIMITS.searchMax}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search users"
            className="pl-9"
            aria-label="Search users"
          />
        </div>
        <Select value={role ?? ALL} onValueChange={(v) => setRole(v === ALL ? null : (v as UserRole))}>
          <SelectTrigger className="w-40" aria-label="Role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every role</SelectItem>
            {ROLES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatRole(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status ?? ALL} onValueChange={(v) => setStatus(v === ALL ? null : (v as AdminUserStatus))}>
          <SelectTrigger className="w-40" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every status</SelectItem>
            {ADMIN_USER_STATUSES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatUserStatus(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={verified ?? ALL}
          onValueChange={(v) => setVerified(v === ALL ? null : (v as "true" | "false"))}
        >
          <SelectTrigger className="w-40" aria-label="Email">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any email</SelectItem>
            <SelectItem value="true">Verified</SelectItem>
            <SelectItem value="false">Not verified</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => setSort(v as "newest" | "oldest")}>
          <SelectTrigger className="w-36" aria-label="Order">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">Newest first</SelectItem>
            <SelectItem value="oldest">Oldest first</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="overflow-x-auto pt-4">
          <ListState
            isLoading={list.isLoading}
            isError={list.isError}
            error={list.error}
            isEmpty={users.length === 0}
            emptyTitle="No users found"
            emptyDescription="Try another search or filter."
            onRetry={() => list.refetch()}
          />
          {users.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Posts</TableHead>
                  <TableHead className="text-right">Comments</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead>Last login</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell>
                      <Link href={`/admin/users/${user.id}`} className="flex items-center gap-3 hover:text-primary">
                        <Avatar className="h-8 w-8">
                          <AvatarImage src={user.avatarUrl ?? undefined} alt="" />
                          <AvatarFallback>{getInitials(user.displayName)}</AvatarFallback>
                        </Avatar>
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{user.displayName}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            @{user.username}, {user.email}
                            {!user.emailVerified && " (not verified)"}
                          </span>
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell>{formatRole(user.role)}</TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(user.status)}>{formatUserStatus(user.status)}</Badge>
                      {user.bannedUntil && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          until {new Date(user.bannedUntil).toLocaleDateString()}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right">{user.postsCount}</TableCell>
                    <TableCell className="text-right">{user.commentsCount}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">{timeAgo(user.createdAt)}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {user.lastLoginAt ? timeAgo(user.lastLoginAt) : "Never"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <LoadMore
            hasNextPage={list.hasNextPage}
            isFetchingNextPage={list.isFetchingNextPage}
            isFetchNextPageError={list.isFetchNextPageError}
            fetchNextPage={list.fetchNextPage}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
