// src/lib/features/profile/profileReturn.ts
//
// A profile opened from somewhere in the app (a chat room, a DM, the Friends tab) can
// offer a way straight back there. The link to the profile carries the page to return
// to and a short name for it: /profile/jonas_dev?back=/chat/pub/r1&backLabel=Book%20club
// The profile then shows "Back to Book club".

export interface ProfileReturn {
  /** A path inside this site, e.g. "/chat/pub/r1". */
  href: string;
  /** What the link says after "Back to", e.g. "Book club". */
  label: string;
}

const LABEL_MAX_LENGTH = 60;

/** The link to a user's profile, remembering where it was opened from. */
export const profileHref = (username: string, back?: ProfileReturn) => {
  const path = `/profile/${encodeURIComponent(username)}`;
  if (!back) return path;
  const params = new URLSearchParams({ back: back.href, backLabel: back.label });
  return `${path}?${params.toString()}`;
};

/**
 * Reads the way back from the profile's address. Only paths on this site are kept:
 * the address can be typed or shared by anyone, so "back" must never send people to
 * another website ("//evil.example" and "/\evil.example" are other websites too).
 */
export const readProfileReturn = (params: URLSearchParams): ProfileReturn | null => {
  const href = params.get("back");
  const label = params.get("backLabel")?.trim();
  if (!href || !label) return null;
  if (!href.startsWith("/") || href.startsWith("//") || href.startsWith("/\\")) return null;
  return {
    href,
    label: label.length > LABEL_MAX_LENGTH ? `${label.slice(0, LABEL_MAX_LENGTH - 1)}…` : label,
  };
};
