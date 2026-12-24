// src/hooks/useAuth.ts
"use client";

import { useMe } from "@/lib/features/auth/authQueries";
import { useAuthAction } from "./useAuthAction";

/** Who is logged in (null for a guest), plus the "log in first" helper. */
export function useAuth() {
  const { data: me } = useMe();
  const requireAuth = useAuthAction();
  return { user: me ?? null, isAuthenticated: Boolean(me), requireAuth };
}
