// src/components/layouts/pages/updates/UpdateCard.tsx
import Link from "next/link";
import { format } from "date-fns";
import type { AppUpdate } from "@/lib/features/updates/updateQueries";
import { formatLabel, formatVersion, stripMarkdown } from "@/lib/utils";

export default function UpdateCard({ update }: { update: AppUpdate }) {
  return (
    <Link
      href={`/updates/${update.id}`}
      className="group flex h-full flex-col gap-3 border bg-card p-6 transition-colors hover:border-primary"
    >
      {update.version && (
        <p className="text-sm font-medium text-primary">Version : {formatVersion(update.version)}</p>
      )}
      <h3 className="text-xl font-semibold leading-snug text-foreground">{update.title}</h3>
      <p className="text-sm text-muted-foreground">
        {formatLabel(update.category)}, {format(new Date(update.publishedAt), "MMM d, yyyy")}
        {update.editedAt ? ", edited" : ""}
      </p>
      <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
        {stripMarkdown(update.content)}
      </p>
    </Link>
  );
}
