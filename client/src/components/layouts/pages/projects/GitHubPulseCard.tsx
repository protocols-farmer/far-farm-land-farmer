// src/components/pages/projects/GitHubPulseCard.tsx
// The project's GitHub card: a repository (stats, languages, latest commits) or, when
// the link is a profile, the person or organization.
"use client";

import React from "react";
import {
  getGitHubCardProblem,
  useGitHubCard,
} from "@/lib/features/github/githubQueries";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { FaGithub as Github } from "react-icons/fa";
import { ExternalLink } from "lucide-react";
import { formatCompactNumber } from "@/lib/utils";
import GitHubSkeleton from "./GitHubSkeleton";
import LanguageDistributionBar from "./LanguageDistributionBar";
import PulseStatusBadge from "./PulseStatusBadge";
import CommitHistoryList from "./CommitHistoryList";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export default function GitHubPulseCard({ githubUrl }: { githubUrl: string }) {
  const { data, isLoading, isError, error, refetch, isFetching } = useGitHubCard(githubUrl);

  if (isLoading) return <GitHubSkeleton />;

  if (isError || !data) {
    const problem = getGitHubCardProblem(error);
    return (
      <Card className="border-dashed bg-muted/20">
        <CardContent className="flex flex-col items-center gap-3 pt-6 text-center">
          <Github className="h-6 w-6 text-muted-foreground" />
          <div className="space-y-1">
            <p className="text-sm font-bold">{problem.title}</p>
            <p className="text-xs text-muted-foreground">{problem.description}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline" size="sm" className="text-xs">
              <a href={githubUrl} target="_blank" rel="noopener noreferrer">
                Open on GitHub <ExternalLink className="ml-1 h-3 w-3" />
              </a>
            </Button>
            {problem.title === "GitHub details unavailable" && (
              <Button
                variant="ghost"
                size="sm"
                className="text-xs"
                onClick={() => refetch()}
                disabled={isFetching}
              >
                Try again
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  /** REPOSITORY */
  if (data.type === "REPO") {
    const stats = [
      { label: "Stars", value: data.stats.stars },
      { label: "Forks", value: data.stats.forks },
    ];
    return (
      <Card className="overflow-hidden border-border/50 shadow-sm transition-shadow">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <a
              href={data.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-w-0 items-center gap-2 hover:text-primary"
              title={`Open ${data.fullName} on GitHub`}
            >
              <Github className="h-5 w-5 shrink-0" />
              <CardTitle className="truncate text-base">{data.fullName}</CardTitle>
            </a>
            <div className="flex shrink-0 items-center gap-2">
              {data.isArchived && (
                <Badge variant="outline" className="text-xs">
                  Archived
                </Badge>
              )}
              <PulseStatusBadge commits={data.recentCommits} />
            </div>
          </div>
          {data.description && (
            <CardDescription className="line-clamp-2 text-xs">
              {data.description}
            </CardDescription>
          )}
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="grid grid-cols-3 gap-4 border-y bg-muted/30 py-3">
            {stats.map((stat) => (
              <div key={stat.label} className="text-center">
                <p className="text-lg font-bold">{formatCompactNumber(stat.value)}</p>
                <p className="text-xs font-semibold text-muted-foreground">{stat.label}</p>
              </div>
            ))}
            <div className="text-center">
              <p className="text-lg font-bold">
                {data.stats.contributors === null
                  ? "—"
                  : formatCompactNumber(data.stats.contributors)}
              </p>
              <p className="text-xs font-semibold text-muted-foreground">Contributors</p>
            </div>
          </div>

          {data.languages.length > 0 && <LanguageDistributionBar languages={data.languages} />}
          {data.recentCommits.length > 0 ? (
            <CommitHistoryList commits={data.recentCommits} />
          ) : (
            <p className="text-xs text-muted-foreground">No commits yet.</p>
          )}
        </CardContent>
      </Card>
    );
  }

  /** PROFILE (person or organization) */
  const isOrganization = data.accountType === "Organization";
  const profileStats: { label: string; value: number }[] = [];
  if (data.stats.followers !== null) {
    profileStats.push({ label: "Followers", value: data.stats.followers });
  }
  if (data.stats.following !== null) {
    profileStats.push({ label: "Following", value: data.stats.following });
  }
  profileStats.push({ label: "Public repos", value: data.stats.publicRepos });
  profileStats.push({ label: "Stars earned", value: data.stats.totalStars });

  return (
    <Card className="overflow-hidden border-border/50 shadow-sm transition-shadow">
      <CardHeader className="pb-4">
        <div className="flex items-center gap-4">
          <Avatar className="h-14 w-14 border border-background shadow-sm">
            <AvatarImage src={data.avatar} alt={data.handle} />
            <AvatarFallback>{data.handle.slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <CardTitle className="truncate text-lg">{data.name}</CardTitle>
              <Badge variant="secondary" className="px-1.5 py-0 text-xs">
                {isOrganization ? "Organization" : "Profile"}
              </Badge>
            </div>
            <CardDescription className="text-xs">@{data.handle}</CardDescription>
          </div>
          <a
            href={data.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open @${data.handle} on GitHub`}
            className="text-muted-foreground hover:text-primary"
          >
            <Github className="h-5 w-5" />
          </a>
        </div>
        {data.bio && <p className="mt-2 text-xs text-muted-foreground">{data.bio}</p>}
      </CardHeader>

      <CardContent>
        <div
          className={
            profileStats.length === 4
              ? "grid grid-cols-2 gap-3 sm:grid-cols-4"
              : "grid grid-cols-2 gap-3"
          }
        >
          {profileStats.map((stat) => (
            <div key={stat.label} className="bg-secondary/30 p-2 text-center">
              <p className="text-sm font-bold">{formatCompactNumber(stat.value)}</p>
              <p className="text-xs text-muted-foreground">{stat.label}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
