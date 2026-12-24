// src/features/github/github.service.ts
//
// Reads public GitHub data for the cards on project pages.
//   Repository: ONE GraphQL request (stats, language sizes WITH their colours, latest
//               commits) + ONE REST request for the contributor count (GraphQL has none).
//   Profile:    ONE GraphQL request (works for people and organizations).
//
// Outcomes: found / not_found (private, renamed, deleted, or never existed: the token can
// only see public data, so a private repository looks exactly like a missing one) /
// github_unavailable (GitHub down, too slow, out of requests, or the token was refused).
// Nothing here throws for GitHub problems: they are logged and become an outcome.
import { inspect } from "node:util";
import { GITHUB_TOKEN } from "../../config/env.ts";
import {
  GITHUB_DEFAULT_LANGUAGE_COLOR,
  GITHUB_GRAPHQL_URL,
  GITHUB_LANGUAGES_COUNT,
  GITHUB_PROFILE_REPOS_FOR_STARS,
  GITHUB_RECENT_COMMITS_COUNT,
  GITHUB_REQUEST_TIMEOUT_MS,
  GITHUB_REST_URL,
} from "./github.types.ts";
import type {
  GitHubCardResult,
  GitHubCommit,
  GitHubLanguage,
  GitHubProfileCard,
  GitHubRepoCard,
} from "./github.types.ts";

// ===========================================================================
// Repository card
// ===========================================================================

const REPO_CARD_QUERY = `
  query RepoCard($owner: String!, $name: String!, $languages: Int!, $commits: Int!) {
    repository(owner: $owner, name: $name) {
      name
      nameWithOwner
      description
      url
      isPrivate
      isArchived
      stargazerCount
      forkCount
      primaryLanguage { name color }
      languages(first: $languages, orderBy: { field: SIZE, direction: DESC }) {
        edges { size node { name color } }
      }
      defaultBranchRef {
        target {
          ... on Commit {
            history(first: $commits) {
              nodes {
                oid
                messageHeadline
                committedDate
                url
                author { name avatarUrl user { login } }
              }
            }
          }
        }
      }
    }
  }
`;

export const getRepoCard = async (owner: string, repo: string): Promise<GitHubCardResult> => {
  // ---- 1. The repository itself (GraphQL) ----
  let response: Response;
  try {
    response = await fetch(GITHUB_GRAPHQL_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${GITHUB_TOKEN}`,
        "content-type": "application/json",
        accept: "application/vnd.github+json",
        "user-agent": "far-farm-land-github-cards",
      },
      body: JSON.stringify({
        query: REPO_CARD_QUERY,
        variables: {
          owner: owner,
          name: repo,
          languages: GITHUB_LANGUAGES_COUNT,
          commits: GITHUB_RECENT_COMMITS_COUNT,
        },
      }),
      signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    process.stderr.write(
      `[GITHUB_REPO] Asking GitHub for ${owner}/${repo} failed (network or timeout): ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "github_unavailable" };
  }

  if (response.status === 401) {
    process.stderr.write(
      `[GITHUB_REPO] GitHub refused the token (401) while reading ${owner}/${repo}: GITHUB_TOKEN is wrong, expired or revoked. Make a new one.\n`,
    );
    return { outcome: "github_unavailable" };
  }
  if (response.status === 403 || response.status === 429) {
    process.stderr.write(
      `[GITHUB_REPO] GitHub rate limit reached (${response.status}) while reading ${owner}/${repo}; remaining=${String(response.headers.get("x-ratelimit-remaining"))}, resets at ${String(response.headers.get("x-ratelimit-reset"))}\n`,
    );
    return { outcome: "github_unavailable" };
  }
  if (!response.ok) {
    process.stderr.write(
      `[GITHUB_REPO] GitHub answered ${response.status} while reading ${owner}/${repo}\n`,
    );
    return { outcome: "github_unavailable" };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    process.stderr.write(
      `[GITHUB_REPO] GitHub's answer for ${owner}/${repo} wasn't readable JSON: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "github_unavailable" };
  }

  // GraphQL answers 200 even for problems: they are listed in "errors".
  const errors = (body as { errors?: { type?: string; message?: string }[] }).errors;
  const repository = (body as { data?: { repository?: unknown } }).data?.repository;

  if (Array.isArray(errors) && errors.length > 0) {
    const isNotFound = errors.every((e) => e.type === "NOT_FOUND");
    if (isNotFound) {
      return { outcome: "not_found" };
    }
    process.stderr.write(
      `[GITHUB_REPO] GitHub reported errors while reading ${owner}/${repo}: ${inspect(errors, { depth: null })}\n`,
    );
    if (repository === null || repository === undefined) {
      return { outcome: "github_unavailable" };
    }
  }

  if (repository === null || repository === undefined) {
    return { outcome: "not_found" };
  }

  const r = repository as {
    name: string;
    nameWithOwner: string;
    description: string | null;
    url: string;
    isPrivate: boolean;
    isArchived: boolean;
    stargazerCount: number;
    forkCount: number;
    primaryLanguage: { name: string; color: string | null } | null;
    languages: { edges: { size: number; node: { name: string; color: string | null } }[] } | null;
    defaultBranchRef: {
      target: {
        history?: {
          nodes: {
            oid: string;
            messageHeadline: string;
            committedDate: string;
            url: string;
            author: { name: string | null; avatarUrl: string; user: { login: string } | null } | null;
          }[];
        };
      } | null;
    } | null;
  };

  // The token only reads public repositories; if one ever comes back private, it is
  // never shown.
  if (r.isPrivate) {
    process.stderr.write(
      `[GITHUB_REPO] GitHub returned the PRIVATE repository ${owner}/${repo}: hidden. Check that GITHUB_TOKEN only has "Public repositories" access.\n`,
    );
    return { outcome: "not_found" };
  }

  const languages: GitHubLanguage[] = [];
  const languageEdges = r.languages?.edges ?? [];
  for (const edge of languageEdges) {
    languages.push({
      name: edge.node.name,
      color: edge.node.color ?? GITHUB_DEFAULT_LANGUAGE_COLOR,
      size: edge.size,
    });
  }

  const recentCommits: GitHubCommit[] = [];
  const commitNodes = r.defaultBranchRef?.target?.history?.nodes ?? [];
  for (const commit of commitNodes) {
    let authorName = "Unknown";
    if (commit.author?.user?.login) {
      authorName = commit.author.user.login;
    } else if (commit.author?.name) {
      authorName = commit.author.name;
    }
    recentCommits.push({
      sha: commit.oid,
      message: commit.messageHeadline,
      date: commit.committedDate,
      url: commit.url,
      author: {
        name: authorName,
        avatarUrl: commit.author?.avatarUrl ?? "",
      },
    });
  }

  let primaryLanguage: { name: string; color: string } | null = null;
  if (r.primaryLanguage !== null) {
    primaryLanguage = {
      name: r.primaryLanguage.name,
      color: r.primaryLanguage.color ?? GITHUB_DEFAULT_LANGUAGE_COLOR,
    };
  }

  // ---- 2. Contributor count (REST: one contributor per page, so the number of the
  // last page IS the count). A failure here only hides this one number. ----
  let contributors: number | null = null;
  let contributorsResponse: Response | null = null;
  try {
    contributorsResponse = await fetch(
      `${GITHUB_REST_URL}/repos/${encodeURIComponent(r.nameWithOwner.split("/")[0] ?? owner)}/${encodeURIComponent(r.name)}/contributors?per_page=1&anon=true`,
      {
        headers: {
          authorization: `Bearer ${GITHUB_TOKEN}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "far-farm-land-github-cards",
        },
        signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS),
      },
    );
  } catch (err) {
    process.stderr.write(
      `[GITHUB_REPO] Counting the contributors of ${owner}/${repo} failed (network or timeout), the card shows it without: ${inspect(err, { depth: null })}\n`,
    );
  }

  if (contributorsResponse !== null) {
    if (contributorsResponse.status === 204) {
      // An empty repository: nobody has committed yet.
      contributors = 0;
    } else if (contributorsResponse.ok) {
      const link = contributorsResponse.headers.get("link");
      const lastPage = link?.match(/[?&]page=(\d+)>;\s*rel="last"/);
      if (lastPage && lastPage[1] !== undefined) {
        contributors = parseInt(lastPage[1], 10);
      } else {
        // No "last" link: everything fit on this one page (0 or 1 contributor).
        let list: unknown = null;
        try {
          list = await contributorsResponse.json();
        } catch (err) {
          process.stderr.write(
            `[GITHUB_REPO] The contributor list of ${owner}/${repo} wasn't readable JSON: ${inspect(err, { depth: null })}\n`,
          );
        }
        if (Array.isArray(list)) {
          contributors = list.length;
        }
      }
    } else {
      // 403 here usually means "too many contributors to list" (very large repositories).
      process.stderr.write(
        `[GITHUB_REPO] GitHub answered ${contributorsResponse.status} for the contributors of ${owner}/${repo}, the card shows it without\n`,
      );
    }
  }

  const card: GitHubRepoCard = {
    type: "REPO",
    name: r.name,
    fullName: r.nameWithOwner,
    description: r.description,
    url: r.url,
    isArchived: r.isArchived,
    primaryLanguage: primaryLanguage,
    stats: {
      stars: r.stargazerCount,
      forks: r.forkCount,
      contributors: contributors,
    },
    languages: languages,
    recentCommits: recentCommits,
  };
  return { outcome: "found", card: card };
};

// ===========================================================================
// Profile card (person or organization)
// ===========================================================================

const PROFILE_CARD_QUERY = `
  query ProfileCard($login: String!, $repos: Int!) {
    repositoryOwner(login: $login) {
      __typename
      login
      avatarUrl
      url
      ... on User {
        name
        bio
        followers { totalCount }
        following { totalCount }
        repositories(
          ownerAffiliations: OWNER
          privacy: PUBLIC
          first: $repos
          orderBy: { field: STARGAZERS, direction: DESC }
        ) {
          totalCount
          nodes { stargazerCount }
        }
      }
      ... on Organization {
        name
        description
        repositories(
          privacy: PUBLIC
          first: $repos
          orderBy: { field: STARGAZERS, direction: DESC }
        ) {
          totalCount
          nodes { stargazerCount }
        }
      }
    }
  }
`;

export const getProfileCard = async (owner: string): Promise<GitHubCardResult> => {
  let response: Response;
  try {
    response = await fetch(GITHUB_GRAPHQL_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${GITHUB_TOKEN}`,
        "content-type": "application/json",
        accept: "application/vnd.github+json",
        "user-agent": "far-farm-land-github-cards",
      },
      body: JSON.stringify({
        query: PROFILE_CARD_QUERY,
        variables: { login: owner, repos: GITHUB_PROFILE_REPOS_FOR_STARS },
      }),
      signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    process.stderr.write(
      `[GITHUB_PROFILE] Asking GitHub for ${owner} failed (network or timeout): ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "github_unavailable" };
  }

  if (response.status === 401) {
    process.stderr.write(
      `[GITHUB_PROFILE] GitHub refused the token (401) while reading ${owner}: GITHUB_TOKEN is wrong, expired or revoked. Make a new one.\n`,
    );
    return { outcome: "github_unavailable" };
  }
  if (response.status === 403 || response.status === 429) {
    process.stderr.write(
      `[GITHUB_PROFILE] GitHub rate limit reached (${response.status}) while reading ${owner}; remaining=${String(response.headers.get("x-ratelimit-remaining"))}, resets at ${String(response.headers.get("x-ratelimit-reset"))}\n`,
    );
    return { outcome: "github_unavailable" };
  }
  if (!response.ok) {
    process.stderr.write(`[GITHUB_PROFILE] GitHub answered ${response.status} while reading ${owner}\n`);
    return { outcome: "github_unavailable" };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    process.stderr.write(
      `[GITHUB_PROFILE] GitHub's answer for ${owner} wasn't readable JSON: ${inspect(err, { depth: null })}\n`,
    );
    return { outcome: "github_unavailable" };
  }

  const errors = (body as { errors?: { type?: string; message?: string }[] }).errors;
  const account = (body as { data?: { repositoryOwner?: unknown } }).data?.repositoryOwner;

  if (Array.isArray(errors) && errors.length > 0) {
    const isNotFound = errors.every((e) => e.type === "NOT_FOUND");
    if (isNotFound) {
      return { outcome: "not_found" };
    }
    process.stderr.write(
      `[GITHUB_PROFILE] GitHub reported errors while reading ${owner}: ${inspect(errors, { depth: null })}\n`,
    );
    if (account === null || account === undefined) {
      return { outcome: "github_unavailable" };
    }
  }

  if (account === null || account === undefined) {
    return { outcome: "not_found" };
  }

  const a = account as {
    __typename: string;
    login: string;
    avatarUrl: string;
    url: string;
    name?: string | null;
    bio?: string | null;
    description?: string | null;
    followers?: { totalCount: number };
    following?: { totalCount: number };
    repositories?: { totalCount: number; nodes: { stargazerCount: number }[] };
  };

  let totalStars = 0;
  const repoNodes = a.repositories?.nodes ?? [];
  for (const node of repoNodes) {
    totalStars = totalStars + node.stargazerCount;
  }

  let accountType: "User" | "Organization" = "User";
  if (a.__typename === "Organization") {
    accountType = "Organization";
  }

  let bio: string | null = null;
  if (accountType === "User") {
    bio = a.bio ?? null;
  } else {
    bio = a.description ?? null;
  }
  if (bio !== null && bio.trim() === "") {
    bio = null;
  }

  let name = a.login;
  if (a.name && a.name.trim() !== "") {
    name = a.name;
  }

  const card: GitHubProfileCard = {
    type: "USER",
    accountType: accountType,
    name: name,
    handle: a.login,
    avatar: a.avatarUrl,
    bio: bio,
    url: a.url,
    stats: {
      followers: accountType === "User" ? (a.followers?.totalCount ?? 0) : null,
      following: accountType === "User" ? (a.following?.totalCount ?? 0) : null,
      publicRepos: a.repositories?.totalCount ?? 0,
      totalStars: totalStars,
    },
  };
  return { outcome: "found", card: card };
};
