// src/lib/features/auth/authQueries.ts
//
// TanStack Query hooks for the auth API. The ["auth", "me"] query is the single source
// of truth for who is logged in: a User, or null for a guest. Every mutation that
// changes who is logged in writes the answer straight into it, and tells the other
// open tabs (BroadcastChannel) so they refetch it.
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { apiRequest, isApiError } from "@/lib/api/client";
import type { OAuthProvider, SessionInfo, User } from "./authTypes";

export const authKeys = {
  me: ["auth", "me"] as const,
  sessions: ["auth", "sessions"] as const,
};

// ---------------------------------------------------------------- tabs in sync

const AUTH_CHANNEL = "ffl-auth";

/** Tell the other tabs that the session changed (login, logout, verify, delete...). */
export const broadcastAuthChange = () => {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(AUTH_CHANNEL);
  channel.postMessage("changed");
  channel.close();
};

/** Called by QueryProvider: refetch the user when another tab changed the session. */
export const listenForAuthChanges = (onChange: () => void) => {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(AUTH_CHANNEL);
  channel.onmessage = () => onChange();
  return () => channel.close();
};

// ---------------------------------------------------------------- cache helpers

/** The user is now logged in (or their data changed): store it. */
export const setSignedInUser = (queryClient: QueryClient, user: User) => {
  queryClient.setQueryData(authKeys.me, user);
};

/**
 * Nobody is logged in any more: drop the user and every piece of their data. The public
 * site settings (["site"]) stay: they are the same for everyone, and MaintenanceGuard
 * would otherwise swap the page for its loading screen.
 */
export const clearSignedInUser = (queryClient: QueryClient) => {
  queryClient.setQueryData(authKeys.me, null);
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== "auth" && query.queryKey[0] !== "site",
  });
};

// ---------------------------------------------------------------- me

/** GET /auth/me. A 401 means "guest", which is a normal answer, not an error. */
export const meQueryOptions = queryOptions({
  queryKey: authKeys.me,
  queryFn: async ({ signal }): Promise<User | null> => {
    try {
      const data = await apiRequest<{ user: User }>("/auth/me", { signal });
      return data.user;
    } catch (error) {
      if (isApiError(error) && error.status === 401) return null;
      throw error;
    }
  },
  // Re-checked when the tab gets focus again, so a session ended elsewhere (logout
  // everywhere, password change, ban) is noticed without a reload.
  staleTime: 60_000,
  refetchOnWindowFocus: true,
});

export const useMe = () => useQuery(meQueryOptions);

// ---------------------------------------------------------------- register / login

export type RegisterBody = {
  email: string;
  password: string;
  confirmPassword: string;
  turnstileToken?: string;
};
type RegisterResponse = { user: User | null; verificationEmailSent: boolean };

export const useRegister = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RegisterBody) =>
      apiRequest<RegisterResponse>("/auth/register", { method: "POST", json: body }),
    onSuccess: async (data) => {
      if (data.user) {
        setSignedInUser(queryClient, data.user);
      } else {
        // The account and session exist; only reading the profile back failed.
        await queryClient.invalidateQueries({ queryKey: authKeys.me });
      }
      broadcastAuthChange();
    },
  });
};

export type LoginBody = { identifier: string; password: string };

export const useLogin = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginBody) =>
      apiRequest<{ user: User }>("/auth/login", { method: "POST", json: body }),
    onSuccess: (data) => {
      setSignedInUser(queryClient, data.user);
      broadcastAuthChange();
    },
  });
};

// ---------------------------------------------------------------- logout

export const useLogout = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<{ loggedOut: true }>("/auth/logout", { method: "POST" }),
    // The API clears the cookies before anything can fail, so this device is logged
    // out either way. An error only means the server-side session may linger.
    onSettled: () => {
      clearSignedInUser(queryClient);
      broadcastAuthChange();
    },
  });
};

export const useLogoutAll = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ loggedOut: true; sessionsRevoked: number }>("/auth/logout-all", {
        method: "POST",
      }),
    onSuccess: () => {
      clearSignedInUser(queryClient);
      broadcastAuthChange();
    },
  });
};

// ---------------------------------------------------------------- email verification

export const useSendVerificationCode = () =>
  useMutation({
    mutationFn: () =>
      apiRequest<{ sent: true; nextAllowedInSeconds: number }>(
        "/auth/email/verification/send",
        { method: "POST" },
      ),
  });

export const useVerifyEmail = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { code: string }) =>
      apiRequest<{ verified: true; alreadyVerified: boolean; user: User | null }>(
        "/auth/email/verification/verify",
        { method: "POST", json: body },
      ),
    onSuccess: async (data) => {
      if (data.user) {
        setSignedInUser(queryClient, data.user);
      } else {
        await queryClient.invalidateQueries({ queryKey: authKeys.me });
      }
      broadcastAuthChange();
    },
  });
};

// ---------------------------------------------------------------- passwords

export const useForgotPassword = () =>
  useMutation({
    mutationFn: (body: { email: string; turnstileToken?: string }) =>
      apiRequest<{ message: string; nextAllowedInSeconds: number }>("/auth/password/forgot", {
        method: "POST",
        json: body,
      }),
  });

export type ResetPasswordBody = { token: string; password: string; confirmPassword: string };

export const useResetPassword = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ResetPasswordBody) =>
      apiRequest<{ reset: true; message: string }>("/auth/password/reset", {
        method: "POST",
        json: body,
      }),
    // A reset logs the account out everywhere, this browser included.
    onSuccess: () => {
      clearSignedInUser(queryClient);
      broadcastAuthChange();
    },
  });
};

export type ChangePasswordBody = {
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
};

export const useChangePassword = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangePasswordBody) =>
      apiRequest<{ changed: true; otherSessionsRevoked: number }>("/auth/password/change", {
        method: "POST",
        json: body,
      }),
    // hasPassword may have changed (Google/GitHub account setting its first password).
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me }),
  });
};

// ---------------------------------------------------------------- delete account

export const useDeleteAccount = () => {
  const queryClient = useQueryClient();
  return useMutation({
    // Schedules the deletion: the account is hidden and logged out everywhere now,
    // and deleted for good at deleteAfter unless the owner logs in and keeps it.
    mutationFn: (body: { password?: string }) =>
      apiRequest<{ scheduled: true; deleteAfter: string }>("/auth/account/delete", {
        method: "POST",
        json: body,
      }),
    onSuccess: () => {
      clearSignedInUser(queryClient);
      broadcastAuthChange();
    },
  });
};

/**
 * "Keep my account": cancels a scheduled deletion and logs in. The token comes from a
 * login on that account (ACCOUNT_PENDING_DELETION), works once and for a few minutes.
 */
export const useRestoreAccount = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { restoreToken: string }) =>
      apiRequest<{ user: User }>("/auth/account/restore", { method: "POST", json: body }),
    onSuccess: (data) => {
      setSignedInUser(queryClient, data.user);
      broadcastAuthChange();
    },
  });
};

// ---------------------------------------------------------------- change of email

export type ChangeEmailBody = { newEmail: string; password?: string };

/** Step 1: sends a code to the new address. The email only changes at step 2. */
export const useRequestEmailChange = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangeEmailBody) =>
      apiRequest<{ sent: true; pendingEmail: string; nextAllowedInSeconds: number }>(
        "/auth/email/change",
        { method: "POST", json: body },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData<User | null>(authKeys.me, (user) =>
        user ? { ...user, pendingEmail: data.pendingEmail } : user,
      );
    },
  });
};

/** Step 2: the code from the new inbox. Returns the user with the new email. */
export const useConfirmEmailChange = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { code: string }) =>
      apiRequest<{ changed: true; user: User | null }>("/auth/email/change/confirm", {
        method: "POST",
        json: body,
      }),
    onSuccess: async (data) => {
      if (data.user) {
        setSignedInUser(queryClient, data.user);
      } else {
        await queryClient.invalidateQueries({ queryKey: authKeys.me });
      }
      broadcastAuthChange();
    },
    // A burned or expired code removes the request on the server: refetch so the
    // form goes back to step 1.
    onError: () => queryClient.invalidateQueries({ queryKey: authKeys.me }),
  });
};

export const useCancelEmailChange = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ cancelled: true }>("/auth/email/change", { method: "DELETE" }),
    onSuccess: () => {
      queryClient.setQueryData<User | null>(authKeys.me, (user) =>
        user ? { ...user, pendingEmail: null } : user,
      );
    },
  });
};

// ---------------------------------------------------------------- active sessions

export const useSessions = (enabled: boolean) =>
  useQuery({
    queryKey: authKeys.sessions,
    queryFn: async ({ signal }) => {
      const data = await apiRequest<{ sessions: SessionInfo[] }>("/auth/sessions", { signal });
      return data.sessions;
    },
    enabled,
  });

export const useRevokeSession = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiRequest<{ revoked: true }>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
};

// ---------------------------------------------------------------- connected accounts

/**
 * Starts connecting Google/GitHub. The password confirms it is really the owner
 * (Google/GitHub-only accounts send none and need a recent login instead). The API
 * answers with the provider's URL (and sets the state cookie), then the browser goes
 * there. It comes back to /settings?linked=<provider> or /settings?linkError=<code>.
 */
export const useLinkProvider = () =>
  useMutation({
    mutationFn: ({ provider, password }: { provider: OAuthProvider; password?: string }) =>
      apiRequest<{ authorizationUrl: string }>(`/auth/oauth/${provider}/link`, {
        method: "POST",
        json: password === undefined ? {} : { password },
      }),
    onSuccess: (data) => {
      window.location.assign(data.authorizationUrl);
    },
  });

export const useUnlinkProvider = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: OAuthProvider) =>
      apiRequest<{ unlinked: true; user: User | null }>(`/auth/oauth/${provider}`, {
        method: "DELETE",
      }),
    onSuccess: async (data) => {
      if (data.user) {
        setSignedInUser(queryClient, data.user);
      } else {
        await queryClient.invalidateQueries({ queryKey: authKeys.me });
      }
    },
  });
};
