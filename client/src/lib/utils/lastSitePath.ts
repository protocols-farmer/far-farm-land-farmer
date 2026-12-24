// src/lib/utils/lastSitePath.ts
//
// Chat is its own full-screen section. Its "Back to site" link returns to the last page
// people were on in the main site, not always the home page. Kept for the browser tab
// only (sessionStorage), and only paths on this site.

const KEY = "ffl-last-site-path";

export const rememberSitePath = (path: string) => {
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Private mode or storage full: "Back to site" falls back to the home page.
  }
};

export const readSitePath = () => {
  try {
    const path = sessionStorage.getItem(KEY);
    return path && path.startsWith("/") && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
};
