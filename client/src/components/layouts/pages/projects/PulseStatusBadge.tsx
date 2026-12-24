// src/components/pages/projects/PulseStatusBadge.tsx
"use client";

import React from "react";
import { GitHubCommit } from "@/lib/features/github/githubTypes";
import { getProjectPulseStatus } from "@/lib/features/github/githubUtils";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export default function PulseStatusBadge({
  commits,
}: {
  commits: GitHubCommit[];
}) {
  const status = getProjectPulseStatus(commits);

  return (
    <Badge
      variant="outline"
      className="flex w-fit items-center gap-1.5 border-none px-0"
      style={{ color: status.color }}
    >
      <span className="font-bold text-xs">
        {status.label}
      </span>
    </Badge>
  );
}
