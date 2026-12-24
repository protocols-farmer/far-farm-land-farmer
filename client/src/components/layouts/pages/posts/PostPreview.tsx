// src/components/layouts/pages/posts/PostPreview.tsx
//
// "Preview" of the create / edit form: the post as readers will see it, built from
// what is in the form right now (nothing is saved). Pictures can be opened full size
// and the table of contents works, exactly like on the real page.
"use client";

import React, { useState } from "react";
import Image from "next/image";
import { Hash, ImageOff, Maximize2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import PostContentArea from "@/components/shared/PostContentArea";
import ImageLightbox from "@/components/shared/ImageLightbox";
import { AuthorAvatar, authorName } from "@/components/shared/PostAuthor";
import type { PostAuthor } from "@/lib/features/posts/postQueries";
import { cn, formatLabel } from "@/lib/utils";
import { visibleTextLength } from "@/lib/features/posts/postSchema";

interface PostPreviewProps {
  category: string;
  title: string;
  description: string;
  content: string;
  tags: string[];
  /** Cover first. Object URLs of new files and URLs of kept images. */
  imageUrls: string[];
  author: PostAuthor | null;
  /** What saving will do: shown in the notice above the preview. */
  willBe: "draft" | "published" | "updated";
}

export default function PostPreview({
  category,
  title,
  description,
  content,
  tags,
  imageUrls,
  author,
  willBe,
}: PostPreviewProps) {
  const [selected, setSelected] = useState(0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const mainImage = imageUrls[Math.min(selected, imageUrls.length - 1)];
  const words = content.replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean).length;
  const readingTime = Math.max(1, Math.ceil(words / 225));
  const hasContent = visibleTextLength(content) > 0;

  const notice =
    willBe === "draft"
      ? "Saved as a draft, only you will see this."
      : willBe === "updated"
        ? "This is how the post will look after you save."
        : "This is how readers will see your post.";

  return (
    <div className="space-y-8">
      <div className="border border-dashed border-primary/50 bg-primary/5 p-3 text-sm">
        <p>
          <span className="font-bold">Preview.</span> {notice} Nothing is saved until you use
          the buttons below.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <header className="space-y-4">
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-primary">
              {category ? formatLabel(category) : "No category yet"}
            </span>
            <span aria-hidden className="inline-block w-3" />
            {readingTime} min read
          </p>
          <div className="flex items-center gap-3">
            <AuthorAvatar author={author} className="h-10 w-10 border" />
            <div>
              <p className="font-semibold">{authorName(author)}</p>
              <p className="text-xs font-bold text-muted-foreground">Just now</p>
            </div>
          </div>
          <h1
            className={cn(
              "break-words text-3xl font-bold leading-tight md:text-4xl",
              !title && "text-muted-foreground",
            )}
          >
            {title || "Your title"}
          </h1>
          <p
            className={cn(
              "text-lg font-medium text-muted-foreground wrap-break-words",
              !description && "italic",
            )}
          >
            {description || "Your short description"}
          </p>
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <Badge key={tag} variant="outline" className="border font-bold text-primary">
                  <Hash className="mr-0.5 h-3 w-3" />
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </header>

        <div className="flex flex-col gap-3">
          <div className="relative aspect-16/10 w-full overflow-hidden border bg-muted">
            {mainImage ? (
              <button
                type="button"
                onClick={() => setLightboxIndex(Math.min(selected, imageUrls.length - 1))}
                className="group absolute inset-0 cursor-zoom-in"
                aria-label="Open the image full size"
              >
                <Image src={mainImage} alt={title || "Cover image"} fill unoptimized className="object-cover" />
                <span className="absolute right-2 bottom-2 border bg-background/80 p-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <Maximize2 className="h-4 w-4" />
                </span>
              </button>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-xs font-bold text-muted-foreground">
                <ImageOff className="h-6 w-6" />
                No images yet
              </div>
            )}
          </div>
          {imageUrls.length > 1 && (
            <div className="grid grid-cols-5 gap-2 border bg-card p-2">
              {imageUrls.map((url, index) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setSelected(index)}
                  aria-label={`Show image ${index + 1}`}
                  className={cn(
                    "relative aspect-square overflow-hidden border transition-all",
                    index === selected ? "border-primary" : "border-transparent opacity-50 hover:opacity-100",
                  )}
                >
                  <Image src={url} alt="" fill unoptimized className="object-cover" sizes="80px" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <Separator />

      {hasContent ? (
        <PostContentArea content={content} />
      ) : (
        <p className="border border-dashed p-8 text-center text-sm text-muted-foreground">
          The content you write will appear here.
        </p>
      )}

      <ImageLightbox
        images={imageUrls.map((url) => ({ url }))}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        title={title}
      />
    </div>
  );
}
