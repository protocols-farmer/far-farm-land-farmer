// src/features/github/github.types.ts
//
// GitHub cards: what a project page shows for its GitHub link.
//   github.com/owner/repo -> a repository card (stats, languages, latest commits)
//   github.com/owner      -> a profile card (a person or an organization)
// Only public data: the server's token has no permissions beyond reading public repos.

// ===========================================================================
// Limits and timings
// ===========================================================================

export const GITHUB_LINK_MAX_LENGTH = 2048;

/** How long a found card is reused before GitHub is asked again. */
export const GITHUB_CARD_CACHE_SECONDS = 600;
/** A link that leads nowhere is remembered for less time (it may be made public soon). */
export const GITHUB_NOT_FOUND_CACHE_SECONDS = 300;

/** GitHub calls give up after this long: a slow GitHub must not hang the page. */
export const GITHUB_REQUEST_TIMEOUT_MS = 8000;

export const GITHUB_RECENT_COMMITS_COUNT = 5;
export const GITHUB_LANGUAGES_COUNT = 8;
/** Stars of a profile are added up over its most starred public repositories. */
export const GITHUB_PROFILE_REPOS_FOR_STARS = 100;

export const GITHUB_GRAPHQL_URL = "https://api.github.com/graphql";
export const GITHUB_REST_URL = "https://api.github.com";

/** GitHub user and organization names: letters, digits and single hyphens, 1-39 long. */
export const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** Repository names: letters, digits, ".", "_" and "-", up to 100 long. */
export const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/** Used when GitHub has no colour for a language. */
export const GITHUB_DEFAULT_LANGUAGE_COLOR = "#8b949e";

// ===========================================================================
// What the API answers
// ===========================================================================

export type GitHubLanguage = {
  name: string;
  color: string;
  /** Bytes of code in this language. */
  size: number;
};

export type GitHubCommit = {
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
};

export type GitHubRepoCard = {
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
};

export type GitHubProfileCard = {
  type: "USER";
  accountType: "User" | "Organization";
  /** Display name, or the handle when none is set. */
  name: string;
  handle: string;
  avatar: string;
  bio: string | null;
  url: string;
  stats: {
    /** null for organizations (they have no followers). */
    followers: number | null;
    following: number | null;
    publicRepos: number;
    /** Stars received across their most starred public repositories. */
    totalStars: number;
  };
};

export type GitHubCard = GitHubRepoCard | GitHubProfileCard;

// ===========================================================================
// Parsed links and service results
// ===========================================================================

export type GitHubTarget =
  | { kind: "repo"; owner: string; repo: string }
  | { kind: "profile"; owner: string };

export type GitHubCardResult =
  | { outcome: "found"; card: GitHubCard }
  | { outcome: "not_found" }
  /** GitHub is down, slow, out of requests, or refused the token. */
  | { outcome: "github_unavailable" };

/** What is kept in the Redis cache (unavailable answers are never cached). */
export type CachedGitHubCard =
  | { outcome: "found"; card: GitHubCard }
  | { outcome: "not_found" };
