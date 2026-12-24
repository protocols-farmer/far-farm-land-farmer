//src/lib/features/auth/authTypes.ts

// ---------------------------------------------------------------------------
// Real API shapes (server/src/features/auth/auth.types.ts). Keep in step.
// ---------------------------------------------------------------------------

export type UserRole =
  | "user"
  | "content_creator"
  | "developer_admin"
  | "developer_super_admin";

export type OAuthProvider = "google" | "github";

/** The colour theme saved on the account: always light, always dark, or follow the device. */
export type ThemePreference = "light" | "dark" | "system";

/** The logged-in user, as GET /auth/me and every auth/profile change return it. */
export type User = {
  id: string;
  email: string;
  emailVerified: boolean;
  username: string;
  displayName: string;
  bio: string | null;
  title: string | null;
  location: string | null;
  githubUrl: string | null;
  xUrl: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  role: UserRole;
  /** false for Google/GitHub accounts that never set a password. */
  hasPassword: boolean;
  /** Applied on every device after login (AccountThemeSync). New accounts: "dark". */
  theme: ThemePreference;
  linkedProviders: OAuthProvider[];
  /** A new address waiting for its 6-digit code (email change), or null. */
  pendingEmail: string | null;
  createdAt: string;
};

/** One logged-in device, as GET /auth/sessions lists it. */
export type SessionInfo = {
  /** The session id (refresh token family). */
  id: string;
  /** true for the browser making the request. */
  current: boolean;
  startedAt: string;
  lastActiveAt: string;
  userAgent: string | null;
  ip: string | null;
};
