// src/components/layouts/pages/opportunities/OpportunityView.tsx
//
// How one opportunity reads: the detail page and the form's preview both use it, so
// the preview is exactly what people will see.
"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { format, formatDistanceToNow } from "date-fns";
import { Building2, CalendarClock, ExternalLink, Globe, Mail, MapPin } from "lucide-react";
import {
  formatSalary,
  formatWorkMode,
  type EmploymentType,
  type OpportunityPoster,
  type OpportunitySalary,
  type WorkMode,
} from "@/lib/features/opportunities/opportunityQueries";
import TiptapRenderer from "@/components/layouts/pages/posts/TiptapRenderer";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn, formatLabel } from "@/lib/utils";

export type OpportunityViewData = {
  title: string;
  companyName: string;
  companyWebsite: string | null;
  companyLogoUrl: string | null;
  location: string;
  employmentType: EmploymentType;
  workMode: WorkMode;
  salary: OpportunitySalary | null;
  description: string;
  responsibilities: string[];
  qualifications: string[];
  tags: string[];
  applyUrl: string | null;
  applyEmail: string | null;
  closesAt: string;
  publishedAt: string | null;
  isClosed: boolean;
  poster: OpportunityPoster | null;
};

/** The company logo, or its first letters when there is none. */
export function CompanyLogo({
  url,
  companyName,
  size = "md",
}: {
  url: string | null;
  companyName: string;
  size?: "sm" | "md" | "lg";
}) {
  const box = size === "sm" ? "h-12 w-12" : size === "lg" ? "h-20 w-20" : "h-14 w-14";
  const pixels = size === "sm" ? 48 : size === "lg" ? 80 : 56;
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border bg-muted/50 text-sm font-semibold uppercase text-muted-foreground",
        box,
      )}
    >
      {url ? (
        <Image
          src={url}
          alt={`${companyName} logo`}
          fill
          sizes={`${pixels}px`}
          className="object-contain p-1"
          // The form's preview shows a picked file (a blob: link) before it is uploaded.
          unoptimized={url.startsWith("blob:")}
        />
      ) : (
        companyName.trim().slice(0, 2) || <Building2 className="h-5 w-5" />
      )}
    </div>
  );
}

/** "Closes in 5 days", "Closed 2 days ago". */
export const closingText = (closesAt: string, isClosed: boolean): string => {
  const when = new Date(closesAt);
  if (isClosed) return `Closed ${formatDistanceToNow(when, { addSuffix: true })}`;
  return `Closes ${formatDistanceToNow(when, { addSuffix: true })}`;
};

export default function OpportunityView({
  data,
  banner,
  actions,
  preview = false,
}: {
  data: OpportunityViewData;
  /** Status notes shown above everything (pending, rejected, closed...). */
  banner?: React.ReactNode;
  /** Buttons for the poster and reviewers, under the apply card. */
  actions?: React.ReactNode;
  /** The form's preview: links don't go anywhere yet. */
  preview?: boolean;
}) {
  const facts = [
    formatLabel(data.employmentType),
    formatWorkMode(data.workMode),
    data.location,
  ];

  return (
    <article className="grid grid-cols-1 gap-10 lg:grid-cols-12">
      <div className="min-w-0 space-y-10 lg:col-span-8">
        {banner}

        <header className="space-y-4">
          <div className="flex items-start gap-4">
            <CompanyLogo url={data.companyLogoUrl} companyName={data.companyName} size="lg" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-primary">
                {data.companyWebsite && !preview ? (
                  <a
                    href={data.companyWebsite}
                    target="_blank"
                    rel="noopener noreferrer nofollow ugc"
                    className="inline-flex items-center gap-1 hover:underline"
                  >
                    {data.companyName || "Company name"}
                    <Globe className="h-3.5 w-3.5" />
                  </a>
                ) : (
                  data.companyName || "Company name"
                )}
              </p>
              <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
                {data.title || "Opportunity title"}
              </h1>
            </div>
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <MapPin className="h-4 w-4" />
            {facts.filter(Boolean).join(", ")}
          </p>
          {data.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {data.tags.map((tag) =>
                preview ? (
                  <Badge key={tag} variant="secondary" className="text-xs">
                    #{tag}
                  </Badge>
                ) : (
                  <Badge key={tag} variant="secondary" className="text-xs" asChild>
                    <Link href={`/opportunities?tags=${encodeURIComponent(tag)}`}>#{tag}</Link>
                  </Badge>
                ),
              )}
            </div>
          )}
        </header>

        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-foreground">About the opportunity</h2>
          {data.description ? (
            <div className="border bg-background p-5 md:p-8">
              <TiptapRenderer content={data.description} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">The description will show here.</p>
          )}
        </section>

        {data.responsibilities.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-foreground">What you&apos;ll do</h2>
            <ul className="space-y-3">
              {data.responsibilities.map((item, index) => (
                <li key={`${index}-${item}`} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center bg-primary/10 text-xs font-bold text-primary">
                    {index + 1}
                  </span>
                  <p className="pt-0.5 text-muted-foreground">{item}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {data.qualifications.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-xl font-semibold text-foreground">What you&apos;ll need</h2>
            <ul className="space-y-3">
              {data.qualifications.map((item, index) => (
                <li key={`${index}-${item}`} className="flex items-start gap-3">
                  <span className="mt-2.5 h-2 w-2 shrink-0 bg-primary" />
                  <p className="text-muted-foreground">{item}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <aside className="space-y-6 lg:col-span-4">
        <Card className="space-y-6 p-6 lg:sticky lg:top-24">
          <div className="space-y-1">
            <h3 className="text-lg font-bold">
              {data.isClosed ? "Applications are closed" : "Interested?"}
            </h3>
            <p className="text-sm text-muted-foreground">
              {data.isClosed
                ? "This opportunity is no longer taking applications."
                : "Apply directly with the company. Far Farm Land never asks you to pay to apply."}
            </p>
          </div>

          <dl className="space-y-3 border-t pt-4 text-sm">
            {data.salary && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Pay</dt>
                <dd className="text-right font-bold text-primary">{formatSalary(data.salary)}</dd>
              </div>
            )}
            {data.publishedAt && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Posted</dt>
                <dd className="text-right">{format(new Date(data.publishedAt), "MMM d, yyyy")}</dd>
              </div>
            )}
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Closing date</dt>
              <dd className="flex items-center gap-1 text-right">
                <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                {format(new Date(data.closesAt), "MMM d, yyyy")}
              </dd>
            </div>
          </dl>

          {!data.isClosed && (
            <div className="space-y-2">
              {data.applyUrl && (
                <Button asChild={!preview} size="lg" className="w-full font-bold">
                  {preview ? (
                    <span>
                      Apply on their website <ExternalLink className="ml-2 h-4 w-4" />
                    </span>
                  ) : (
                    <a href={data.applyUrl} target="_blank" rel="noopener noreferrer nofollow ugc">
                      Apply on their website <ExternalLink className="ml-2 h-4 w-4" />
                    </a>
                  )}
                </Button>
              )}
              {data.applyEmail && (
                <Button
                  asChild={!preview}
                  size="lg"
                  variant={data.applyUrl ? "outline" : "default"}
                  className="w-full font-bold"
                >
                  {preview ? (
                    <span>
                      <Mail className="mr-2 h-4 w-4" /> Apply by email
                    </span>
                  ) : (
                    <a href={`mailto:${data.applyEmail}`}>
                      <Mail className="mr-2 h-4 w-4" /> Apply by email
                    </a>
                  )}
                </Button>
              )}
              {data.applyEmail && (
                <p className="break-all text-center text-xs text-muted-foreground">{data.applyEmail}</p>
              )}
            </div>
          )}

          <div className="flex items-center gap-3 border-t pt-4">
            <AuthorLink author={data.poster} className="flex min-w-0 items-center gap-3">
              <AuthorAvatar author={data.poster} className="h-9 w-9" />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Posted by</p>
                <p className="truncate text-sm font-semibold">{authorName(data.poster)}</p>
              </div>
            </AuthorLink>
          </div>
        </Card>

        {actions}
      </aside>
    </article>
  );
}
