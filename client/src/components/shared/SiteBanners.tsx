//src/components/shared/SiteBanners.tsx
"use client";

import React, { useEffect, useRef, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { useMe } from "@/lib/features/auth/authQueries";
import { ADMIN_ROLES, type SiteSettings } from "@/lib/features/site/siteQueries";
import { cn } from "@/lib/utils";

// The announcement the visitor closed, remembered by its publish time: a new one shows
// again. Kept in localStorage and shared by every open tab (the "storage" event).
const DISMISSED_ANNOUNCEMENT_KEY = "ffl:dismissed-announcement";
const DISMISSED_CHANGE_EVENT = "ffl:dismissed-announcement-change";

const readDismissed = (): string | null => {
  try {
    return window.localStorage.getItem(DISMISSED_ANNOUNCEMENT_KEY);
  } catch {
    // Storage blocked (private mode): the banner simply can't stay closed.
    return null;
  }
};

const subscribeToDismissed = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener(DISMISSED_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(DISMISSED_CHANGE_EVENT, onChange);
  };
};

const saveDismissed = (publishedAt: string) => {
  try {
    window.localStorage.setItem(DISMISSED_ANNOUNCEMENT_KEY, publishedAt);
  } catch (err) {
    console.error("[SiteBanners] Could not remember the closed announcement", err);
  }
  window.dispatchEvent(new Event(DISMISSED_CHANGE_EVENT));
};

const TONE_CLASSES: Record<NonNullable<SiteSettings["announcement"]>["tone"], string> = {
  info: "bg-primary/10 border-primary/30",
  success: "bg-emerald-500/10 border-emerald-500/30",
  warning: "bg-amber-500/10 border-amber-500/30",
};

/**
 * The site-wide banners, set by admins in Admin > Settings:
 * - maintenance: the site is read-only for members (admins can still change things);
 * - the announcement: for everyone, until it ends or the visitor closes it.
 */
export default function SiteBanners({ site }: { site: SiteSettings }) {
  const { data: user } = useMe();
  const isAdmin = Boolean(user && ADMIN_ROLES.includes(user.role));

  const announcement = site.announcement;
  // On the server (and the first render) nothing counts as closed yet: "undefined"
  // keeps the banner hidden until the browser's answer is known, so it never flashes.
  const dismissedAt = useSyncExternalStore<string | null | undefined>(
    subscribeToDismissed,
    readDismissed,
    () => undefined,
  );

  const showAnnouncement =
    announcement !== null && dismissedAt !== undefined && dismissedAt !== announcement.publishedAt;

  const maintenanceRef = useRef<HTMLDivElement | null>(null);
  const announcementRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (!site.maintenance.enabled || !maintenanceRef.current) {
      root.style.setProperty("--maintenance-banner-h", "0px");
      return;
    }
    const el = maintenanceRef.current;
    const sync = () => {
      root.style.setProperty(
        "--maintenance-banner-h",
        `${Math.ceil(el.getBoundingClientRect().height)}px`,
      );
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty("--maintenance-banner-h", "0px");
    };
  }, [site.maintenance.enabled, site.maintenance.message, isAdmin]);

  useEffect(() => {
    const root = document.documentElement;
    if (!showAnnouncement || !announcement || !announcementRef.current) {
      root.style.setProperty("--announcement-banner-h", "0px");
      return;
    }
    const el = announcementRef.current;
    const sync = () => {
      root.style.setProperty(
        "--announcement-banner-h",
        `${Math.ceil(el.getBoundingClientRect().height)}px`,
      );
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty("--announcement-banner-h", "0px");
    };
  }, [showAnnouncement, announcement]);

  return (
    <>
      {site.maintenance.enabled && (
        <div
          ref={maintenanceRef}
          role="status"
          className="sticky top-0 z-50 border-b border-orange-500/50 bg-background"
        >
          <div className="bg-orange-500/10 px-4 py-2">
            <div className="mx-auto flex max-w-6xl flex-col gap-0.5 text-sm">
              <p className="font-semibold text-foreground">
                {isAdmin
                  ? "Maintenance mode is on. Members can only look around; you can still make changes."
                  : "Far Farm Land is under maintenance. You can look around, but changes are paused for now."}
              </p>
              {site.maintenance.message && (
                <p className="text-muted-foreground">{site.maintenance.message}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {showAnnouncement && announcement && (
        <div
          ref={announcementRef}
          role="status"
          className={cn("border-b px-4 py-2", TONE_CLASSES[announcement.tone])}
        >
          <div className="mx-auto flex max-w-6xl items-start justify-between gap-3">
            <p className="text-sm text-foreground">
              {announcement.message}
              {announcement.link && (
                <>
                  {" "}
                  <a
                    href={announcement.link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline underline-offset-4 hover:text-primary"
                  >
                    {announcement.link.label}
                  </a>
                </>
              )}
            </p>
            <button
              type="button"
              onClick={() => saveDismissed(announcement.publishedAt)}
              aria-label="Close the announcement"
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
