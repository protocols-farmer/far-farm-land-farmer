// src/lib/features/site/siteQueries.ts
//
// TanStack Query hooks for the site-wide settings (server/src/features/site and
// server/src/features/admin/admin.settings.*):
//   GET   /site              maintenance, registrations and the announcement, for everyone
//   GET   /admin/settings    the same, for admins, with who changed it and what they may change
//   PATCH /admin/settings    maintenance and registrations: super admins; the announcement: any admin
//
// ["site"] is kept when someone logs out (see clearSignedInUser): it isn't personal, and
// MaintenanceGuard waits for it. The admin copy lives under ["admin", ...] and goes.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

// ---------------------------------------------------------------- shapes

export const ANNOUNCEMENT_TONES = ["info", "success", "warning"] as const;
export type AnnouncementTone = (typeof ANNOUNCEMENT_TONES)[number];

export type SiteSettings = {
  maintenance: {
    enabled: boolean;
    /** null = the standard text. */
    message: string | null;
    startedAt: string | null;
  };
  registrations: {
    open: boolean;
    /** Shown on the sign-up page while closed. null = the standard text. */
    closedMessage: string | null;
  };
  /** null when there is none, or it has ended. */
  announcement: {
    message: string;
    tone: AnnouncementTone;
    link: { url: string; label: string } | null;
    /** A closed banner is remembered by this time: a new announcement shows again. */
    publishedAt: string;
    endsAt: string | null;
  } | null;
};

type AdminPerson = { id: string; username: string; displayName: string; avatarUrl: string | null };

export type AdminSiteSettings = {
  maintenance: SiteSettings["maintenance"];
  registrations: SiteSettings["registrations"];
  /** Kept after its end date; "live" says whether it still shows. */
  announcement: (NonNullable<SiteSettings["announcement"]> & { live: boolean }) | null;
  updatedAt: string;
  updatedBy: AdminPerson | null;
  viewerCan: {
    changeMaintenance: boolean;
    changeRegistrations: boolean;
    changeAnnouncement: boolean;
  };
};

/** PATCH /admin/settings: only what is sent changes. announcement: null takes it down. */
export type SiteSettingsChanges = {
  maintenanceEnabled?: boolean;
  /** "" = the standard text. */
  maintenanceMessage?: string;
  registrationsOpen?: boolean;
  registrationsClosedMessage?: string;
  announcement?: {
    message: string;
    tone: AnnouncementTone;
    linkUrl: string | null;
    linkLabel: string | null;
    /** ISO time, or null = until taken down. */
    endsAt: string | null;
  } | null;
};

// The API's limits (server/src/features/site/site.types.ts).
export const SITE_LIMITS = {
  maintenanceMessageMax: 300,
  registrationsClosedMessageMax: 300,
  announcementMessageMax: 500,
  announcementLinkUrlMax: 500,
  announcementLinkLabelMax: 40,
  announcementMaxDays: 365,
} as const;

/** Who may open the admin settings. */
export const ADMIN_ROLES = ["developer_admin", "developer_super_admin"];

// ---------------------------------------------------------------- keys

export const siteKeys = {
  public: ["site"] as const,
  admin: ["admin", "settings"] as const,
};

// ---------------------------------------------------------------- reads

/**
 * GET /site. Checked every minute and when the tab gets focus again, so an admin's
 * switch reaches open pages without a reload.
 */
export const useSiteSettings = () =>
  useQuery({
    queryKey: siteKeys.public,
    queryFn: ({ signal }) =>
      apiRequest<{ site: SiteSettings }>("/site", { signal }).then((data) => data.site),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

export const useAdminSiteSettings = (enabled: boolean) =>
  useQuery({
    queryKey: siteKeys.admin,
    queryFn: ({ signal }) =>
      apiRequest<{ settings: AdminSiteSettings }>("/admin/settings", { signal }).then(
        (data) => data.settings,
      ),
    enabled,
  });

// ---------------------------------------------------------------- writes

export const useUpdateSiteSettings = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: SiteSettingsChanges) =>
      apiRequest<{ settings: AdminSiteSettings; changed: string[] }>("/admin/settings", {
        method: "PATCH",
        json: changes,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(siteKeys.admin, data.settings);
      // The banners on this page follow at once.
      queryClient.invalidateQueries({ queryKey: siteKeys.public });
    },
  });
};
