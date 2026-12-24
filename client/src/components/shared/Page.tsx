// src/components/shared/Page.tsx
// Shared page frame so every screen uses the same width, spacing and title style.
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";

type PageProps = {
  /** "wide" for lists, dashboards and detail pages; "narrow" for forms and reading. */
  width?: "wide" | "narrow";
  className?: string;
  children: React.ReactNode;
};

export function Page({ width = "wide", className, children }: PageProps) {
  // Every page shares the same left edge; "narrow" only limits the line length.
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div
        className={cn(
          "w-full space-y-8",
          width === "narrow" && "max-w-3xl",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

type PageHeaderProps = {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Small line above the title, e.g. a category or version. */
  eyebrow?: React.ReactNode;
  /** Buttons shown on the right (below the title on small screens). */
  actions?: React.ReactNode;
  back?: { href: string; label: string };
  className?: string;
};

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  back,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn("space-y-4", className)}>
      {back && (
        <Link
          href={back.href}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-2">
          {eyebrow && (
            <p className="text-sm font-medium text-primary">{eyebrow}</p>
          )}
          <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
            {title}
          </h1>
          {description && (
            <p className="max-w-2xl text-base text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}

/** Second-level heading inside a page. */
export function SectionTitle({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2 className={cn("text-xl font-semibold text-foreground", className)}>
      {children}
    </h2>
  );
}
