// src/lib/utils/safeRedirect.ts

/**
 * A callbackUrl from the address bar, made safe to navigate to. Only paths on this
 * site are allowed ("/posts?x=1"); "https://evil.example", "//evil.example" and
 * "/\evil.example" fall back, so a link can't send people to another site after
 * they log in (open redirect).
 */
export const safeCallbackUrl = (raw: string | null, fallback = "/"): string => {
  if (!raw) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001F\u007F]/.test(raw)) return fallback;
  return raw;
};
