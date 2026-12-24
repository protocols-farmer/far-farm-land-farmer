// src/components/layouts/pages/learn/SharedView.tsx
//
// What a shared link opens, read-only: a shelf (its documents) or one document.
// /learn/shared/[token] and /learn/shared/[token]/doc/[documentId].
"use client";

import { useState } from "react";
import Link from "next/link";
import { Library, Link2Off, Loader2 } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useShared, useSharedDocument } from "@/lib/features/learn/learnQueries";
import {
  LEARN_KIND_LABELS,
  type LearnDocument,
  type LearnOwner,
  type LearnSearchHit,
} from "@/lib/features/learn/learnTypes";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import DocumentContent from "./DocumentContent";
import { KIND_ICONS } from "./LearnLibrary";
import { BookshelfCase, ViewModeToggle, type LearnViewMode } from "./BookshelfView";

function SharedBy({ owner }: { owner: LearnOwner }) {
  return (
    <Link href={`/profile/${owner.username}`} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
      <Avatar className="h-6 w-6 border">
        <AvatarImage src={owner.profileImage || undefined} />
        <AvatarFallback className="bg-muted text-[10px] font-bold">{owner.username.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      Shared by <span className="font-semibold text-foreground">{owner.displayName}</span>
    </Link>
  );
}

function LinkGone({ message }: { message: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex h-12 w-12 items-center justify-center bg-muted text-muted-foreground">
        <Link2Off className="h-6 w-6" />
      </span>
      <h1 className="text-xl font-bold">This link doesn&apos;t work</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{message}</p>
      <Button asChild variant="outline" className="font-bold">
        <Link href="/learn">Go to your library</Link>
      </Button>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
    </div>
  );
}

function SharedDocumentFrame({
  document,
  filePath,
  backHref,
  backLabel,
  owner,
}: {
  document: LearnDocument;
  filePath: string;
  backHref: string | null;
  backLabel: string;
  owner: LearnOwner | null;
}) {
  const Icon = KIND_ICONS[document.kind];
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center bg-primary/15 text-primary">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-bold md:text-base" title={document.title}>
            {document.title}
          </h1>
          <p className="truncate text-xs text-muted-foreground">
            {backHref ? (
              <Link href={backHref} className="hover:text-foreground hover:underline">
                {backLabel}
              </Link>
            ) : (
              backLabel
            )}
            {` · ${LEARN_KIND_LABELS[document.kind]} · Read only`}
          </p>
        </div>
        {owner && <SharedBy owner={owner} />}
      </div>
      <DocumentContent document={document} filePath={filePath} />
    </section>
  );
}

export function SharedLinkView({ token }: { token: string }) {
  const { data, isLoading, isError, error } = useShared(token);
  const [chosenMode, setChosenMode] = useState<LearnViewMode | null>(null);
  if (isLoading) return <Loading />;
  if (isError || !data) {
    return <LinkGone message={getErrorMessage(error, "The owner may have turned the link off.")} />;
  }
  const shared = data.data.shared;

  if (shared.kind === "document") {
    return (
      <SharedDocumentFrame
        document={shared.document}
        filePath={`/learn/shared/${token}/documents/${shared.document.id}/file`}
        backHref={null}
        backLabel={shared.document.shelfName}
        owner={shared.owner}
      />
    );
  }

  const isDecorated =
    shared.shelf.woodTone !== "walnut" ||
    shared.shelf.decoration !== "none" ||
    shared.documents.some((doc) => doc.coverStyle !== "realistic" || doc.coverColor !== "burgundy");
  const viewMode: LearnViewMode = chosenMode ?? (isDecorated ? "bookshelf" : "grid");
  const hits: LearnSearchHit[] = shared.documents.map((doc) => ({ ...doc, match: null }));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <p className="text-sm font-medium text-primary">Shared shelf · Read only</p>
            <h1 className="break-words text-3xl font-bold leading-tight md:text-4xl">{shared.shelf.name}</h1>
            {shared.shelf.description && (
              <p className="max-w-2xl text-base text-muted-foreground">{shared.shelf.description}</p>
            )}
            <SharedBy owner={shared.owner} />
          </div>
          {shared.documents.length > 0 && <ViewModeToggle value={viewMode} onChange={setChosenMode} />}
        </header>
        {shared.documents.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border border-dashed bg-muted/20 p-12 text-center">
            <Library className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">This shelf is empty for now.</p>
          </div>
        ) : viewMode === "bookshelf" ? (
          <BookshelfCase
            shelfId={shared.shelf.id}
            title={shared.shelf.name}
            description={shared.shelf.description}
            woodTone={shared.shelf.woodTone}
            decoration={shared.shelf.decoration}
            documents={hits}
            hrefForDocument={(doc) => `/learn/shared/${token}/doc/${doc.id}`}
            canEdit={false}
            canReorder={false}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shared.documents.map((document) => {
              const Icon = KIND_ICONS[document.kind];
              return (
                <Card key={document.id} className="relative flex items-start gap-3 border bg-card p-4 transition-colors hover:border-primary/60">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-primary/15 text-primary">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/learn/shared/${token}/doc/${document.id}`}
                      className="line-clamp-2 break-words font-semibold hover:text-primary hover:underline"
                    >
                      <span className="absolute inset-0" aria-hidden />
                      {document.title}
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {LEARN_KIND_LABELS[document.kind]}
                      {document.pageCount > 0 && ` · ${document.pageCount} ${document.pageCount === 1 ? "page" : "pages"}`}
                    </p>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function SharedDocumentView({ token, documentId }: { token: string; documentId: string }) {
  const { data, isLoading, isError, error } = useSharedDocument(token, documentId);
  if (isLoading) return <Loading />;
  if (isError || !data) {
    return <LinkGone message={getErrorMessage(error, "The owner may have turned the link off.")} />;
  }
  const document = data.data.document;
  return (
    <SharedDocumentFrame
      document={document}
      filePath={`/learn/shared/${token}/documents/${document.id}/file`}
      backHref={`/learn/shared/${token}`}
      backLabel={document.shelfName}
      owner={null}
    />
  );
}
