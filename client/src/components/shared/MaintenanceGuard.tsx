//src/components/shared/MaintenanceGuard.tsx
"use client";

import React, { useEffect } from "react";
import { useSiteSettings } from "@/lib/features/site/siteQueries";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import SiteBanners from "./SiteBanners";

/**
 * Waits for the site settings (GET /site), then shows the site with its banners. During
 * maintenance the site stays open to read: the banner says so, and the API refuses
 * changes (MAINTENANCE_MODE) except from admins.
 */
export default function MaintenanceGuard({
  children,
}: {
  children: React.ReactNode;
}) {
  const { data: site, isLoading, isError, error } = useSiteSettings();

  // Only when there is nothing to show: a failed background check keeps the last answer.
  const isServerDown = isError && site === undefined;

  useEffect(() => {
    if (isError) {
      console.warn("Couldn't reach the server.", error);
    }
  }, [isError, error]);

  const handleReload = () => {
    window.location.reload();
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary/40" />
        <p className="mt-4 text-xs font-bold text-muted-foreground/40">
          Waking up system
        </p>
      </div>
    );
  }

  if (isServerDown || site === undefined) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 animate-in fade-in duration-500">
        <div className="mx-auto flex w-full max-w-105 flex-col items-center space-y-10 text-center">

          <div className="space-y-4 w-full">
            <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
              Can&apos;t connect
            </h1>
            <p className="text-muted-foreground font-medium text-sm leading-relaxed">
              The site is offline for an update. Logging in is paused for now, please check back soon.{" "}
              Please check back shortly or{" "}
              <span
                className="underline underline-offset-4 cursor-pointer hover:text-primary transition-colors font-bold"
                onClick={handleReload}
              >
                reload
              </span>{" "}
              the page.
            </p>

            <div className="border bg-muted/20 p-6 text-sm text-left w-full space-y-3">
              <p className="font-bold text-xs text-primary">
                Current status
              </p>
              <p className="text-muted-foreground leading-relaxed">
                Waiting for the server to come back.
              </p>
            </div>
          </div>

          <div className="flex w-full flex-col gap-3 pt-8 border-t border-border/50">
            <Button
              onClick={handleReload}
              className="w-full font-bold h-11"
            >
              Retry connection
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <SiteBanners site={site} />
      {children}
    </>
  );
}
