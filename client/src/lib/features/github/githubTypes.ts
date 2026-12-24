// client/src/lib/features/github/githubTypes.ts
// Mirrors server/src/features/github/github.types.ts (GET /github/card).

export interface GitHubLanguage {
  name: string;
  color: string;
  /** Bytes of code in this language. */
  size: number;
}

export interface GitHubCommit {
  sha: string;
  /** First line of the commit message. */
  message: string;
  date: string;
  url: string;
  author: {
    /** GitHub username when the commit is linked to an account, else the git name. */
    name: string;
    avatarUrl: string;
  };
}

/** github.com/owner/repo */
export interface GitHubRepoPulseDto {
  type: "REPO";
  name: string;
  /** "owner/name" */
  fullName: string;
  description: string | null;
  url: string;
  isArchived: boolean;
  primaryLanguage: { name: string; color: string } | null;
  stats: {
    stars: number;
    forks: number;
    /** null = GitHub couldn't count them (very large repositories). */
    contributors: number | null;
  };
  languages: GitHubLanguage[];
  recentCommits: GitHubCommit[];
}

/** github.com/owner (a person or an organization) */
export interface GitHubProfileDto {
  type: "USER";
  accountType: "User" | "Organization";
  name: string;
  handle: string;
  avatar: string;
  bio: string | null;
  url: string;
  stats: {
    /** null for organizations. */
    followers: number | null;
    following: number | null;
    publicRepos: number;
    /** Stars received across their most starred public repositories. */
    totalStars: number;
  };
}

export type GitHubResponseDto = GitHubRepoPulseDto | GitHubProfileDto;
