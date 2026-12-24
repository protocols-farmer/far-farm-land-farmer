"use client";

import React from "react";
import { GitHubCommit } from "@/lib/features/github/githubTypes";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export default function CommitHistoryList({
  commits,
}: {
  commits: GitHubCommit[];
}) {
  return (
    <div className="space-y-4">
      <h4 className="text-xs font-semibold text-muted-foreground">
        Recent activity</h4>
      <div className="space-y-3">
        {commits.map((commit) => (
          <div key={commit.sha} className="flex items-start gap-3">
            <Avatar className="h-6 w-6 border">
              <AvatarImage src={commit.author.avatarUrl || undefined} alt={commit.author.name} />
              <AvatarFallback>{commit.author.name[0]}</AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <a
                href={commit.url}
                target="_blank"
                rel="noopener noreferrer"
                title={commit.message}
                className="mb-1 block text-sm leading-none text-foreground line-clamp-1 hover:text-primary hover:underline"
              >
                {commit.message}
              </a>
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-primary/80">
                  {commit.author.name}
                </span>
                {" • "}
                {formatDistanceToNow(new Date(commit.date), {
                  addSuffix: true,
                })}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
