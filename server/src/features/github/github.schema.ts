// src/features/github/github.schema.ts
import { inspect } from "node:util";
import { z } from "zod";
import {
  GITHUB_LINK_MAX_LENGTH,
  GITHUB_OWNER_PATTERN,
  GITHUB_REPO_PATTERN,
} from "./github.types.ts";
import type { GitHubTarget } from "./github.types.ts";

// GET /github/card?url=...
// Accepted: https://github.com/owner/repo (anything after the repo is ignored, so a link
// to a file, a branch or an issue still shows its repository) and https://github.com/owner.
// The link is turned into { kind, owner, repo } here: nothing else of it reaches GitHub.
export const githubCardQuerySchema = z.strictObject({
  url: z
    .string({ error: "Please give a GitHub link." })
    .trim()
    .min(1, { error: "Please give a GitHub link." })
    .max(GITHUB_LINK_MAX_LENGTH, { error: "That link is too long." })
    .transform((value, ctx): GitHubTarget => {
      if (!URL.canParse(value)) {
        ctx.addIssue({ code: "custom", message: "That doesn't look like a GitHub link." });
        return z.NEVER;
      }
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch (err) {
        process.stderr.write(`[GITHUB_SCHEMA] Parsing GitHub link failed: ${inspect(err, { depth: null })}\n`);
        ctx.addIssue({ code: "custom", message: "That doesn't look like a GitHub link." });
        return z.NEVER;
      }

      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        ctx.addIssue({ code: "custom", message: "That doesn't look like a GitHub link." });
        return z.NEVER;
      }
      const host = parsed.hostname.toLowerCase();
      if (host !== "github.com" && host !== "www.github.com") {
        ctx.addIssue({ code: "custom", message: "Only github.com links can show a GitHub card." });
        return z.NEVER;
      }

      const parts = parsed.pathname.split("/").filter((part) => part !== "");
      if (parts.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "Link a repository (github.com/owner/repo) or a profile (github.com/owner).",
        });
        return z.NEVER;
      }

      const owner = parts[0];
      if (owner === undefined || !GITHUB_OWNER_PATTERN.test(owner)) {
        ctx.addIssue({ code: "custom", message: "That GitHub username isn't valid." });
        return z.NEVER;
      }

      if (parts.length === 1) {
        return { kind: "profile", owner: owner };
      }

      let repo = parts[1] ?? "";
      if (repo.toLowerCase().endsWith(".git")) {
        repo = repo.slice(0, -4);
      }
      if (!GITHUB_REPO_PATTERN.test(repo) || repo === "." || repo === "..") {
        ctx.addIssue({ code: "custom", message: "That GitHub repository name isn't valid." });
        return z.NEVER;
      }

      return { kind: "repo", owner: owner, repo: repo };
    }),
});
