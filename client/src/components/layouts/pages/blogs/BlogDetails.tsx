//src/components/pages/blogs/BlogDetails.tsx
"use client";

import React, { useState, useEffect, useMemo } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import toast from "react-hot-toast";

import {
  usePost,
  useRecordPostView,
  useDeletePost,
  getPostDate,
} from "@/lib/features/posts/postQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { canDeletePost, canEditPost } from "@/lib/utils/postPermissions";
import { getTagHref } from "@/lib/utils/url";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";

import PostInteractionHub from "@/components/shared/PostInteractionHub";
import CommentSection from "../posts/CommentSection";
// --- TIPTAP RENDERER IMPORT ---
import PostContentArea from "@/components/shared/PostContentArea";
import ImageLightbox from "@/components/shared/ImageLightbox";
import PostDraftBanner from "@/components/shared/PostDraftBanner";
import { readingMinutes } from "@/lib/utils/readingTime";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Edit, MoreHorizontal, Loader2 } from "lucide-react";
import { ChevronLeft } from "lucide-react";
import { cn, formatLabel } from "@/lib/utils";
import {
  CornerFlourish,
  FlourishOrnate,
  SideFlourish,
} from "@/components/shared/flourishes";

export default function BlogDetails({ postId }: { postId: string }) {
  const router = useRouter();
  const { data: post, isLoading, isError } = usePost(postId);
  const { data: me } = useMe();
  const deletePost = useDeletePost();
  const isDeleting = deletePost.isPending;
  useRecordPostView(postId, post?.status === "published");

  const [selectedImage, setSelectedImage] = useState<string | undefined>();
  const [isImageLoading, setIsImageLoading] = useState(true);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const mainImage = selectedImage || post?.images?.[0]?.url;

  const readingTime = useMemo(
    () => readingMinutes(post?.content ?? ""),
    [post?.content],
  );


  const handleDelete = async () => {
    if (!post) return;
    try {
      await deletePost.mutateAsync(post.id);
      toast.success("Blog post deleted.");
      router.push("/posts?category=BLOG");
    } catch (err) {
      toast.error(getErrorMessage(err, "Deletion failed."));
    }
  };

  if (isLoading)
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="animate-pulse text-xs font-bold text-muted-foreground">
          Loading content...</p>
      </div>
    );

  if (isError || !post)
    return (
      <div className="container py-20">
        <Alert
          variant="destructive"
          className="mx-auto max-w-xl border"
        >
          <AlertTitle className="font-bold">
            Post not found OR an error Occurred
          </AlertTitle>
          <AlertDescription className="font-medium">
            The requested blog post was not found. Please check the URL or try
            again later.
          </AlertDescription>
        </Alert>
      </div>
    );

  return (
    <section className="space-y-10 max-w-6xl mx-auto">
      <PostDraftBanner post={post} />
      {/* --- INTRO SECTION --- */}
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
        <div className="flex flex-col space-y-6">
          <header className="space-y-4">
            <Link
              href="/posts?category=BLOG"
              className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="h-4 w-4" />
              All blogs
            </Link>

            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-primary">
                {formatLabel(post.category)}
              </span>
              <span aria-hidden className="inline-block w-3" />
              {readingTime} min read
            </p>
            <div className="flex items-center gap-3">
              <AuthorLink
                author={post.author}
                className="flex items-center gap-3 group"
              >
                <AuthorAvatar author={post.author} className="h-10 w-10 border" />
                <div>
                  <p className="font-semibold group-hover:underline">
                    {authorName(post.author)}
                  </p>
                  <p className="text-xs text-muted-foreground font-bold">
                    {post.status === "draft" ? "Draft started" : "Created"}{" "}
                    {formatDistanceToNow(new Date(getPostDate(post)), {
                      addSuffix: true,
                    })}
                  </p>
                </div>
              </AuthorLink>
            </div>
            <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
              {post.title}
            </h1>

            <p className="text-xl text-muted-foreground font-medium wrap-break-words">
              {post.description}
            </p>

            {(canEditPost(me, post) || canDeletePost(me, post)) && (
              <div className="flex items-center gap-3">
                {canEditPost(me, post) && (
                  <Button
                    asChild
                    variant="outline"
                    className="flex-1 font-bold border"
                  >
                    <Link href={`/posts/${post.id}/update`}>
                       Edit blog
              </Link>
                  </Button>
                )}

                {canDeletePost(me, post) && (
                  <AlertDialog>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="outline"
                          className="border"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="border"
                      >
                        <AlertDialogTrigger asChild>
                          <DropdownMenuItem className="text-destructive font-bold cursor-pointer">
                             Delete blog
                  </DropdownMenuItem>
                        </AlertDialogTrigger>
                      </DropdownMenuContent>
                    </DropdownMenu>
  
                    <AlertDialogContent className="border">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="font-bold text-2xl">
                          Confirm deletion
          </AlertDialogTitle>
                        <AlertDialogDescription className="font-medium">
                          This will permanently remove this Blog from the
                          database. This cannot be undone.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel className="cursor-pointer font-bold border">
                          Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                          onClick={handleDelete}
                          className="bg-destructive text-foreground cursor-pointer font-bold hover:bg-destructive/90 font-bolder border"
                        >
                          {isDeleting ? "Deleting..." : "Confirm deletion"}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
            )}
          </header>

          {post.status === "published" && <PostInteractionHub post={post} />}

          <div className="space-y-3">
            <h3 className="font-bold text-primary">Technical tags</h3>
            <div className="flex flex-wrap gap-3">
              {post.tags.map((tag) => (
                <Link key={tag} href={getTagHref(tag)}>
                <Badge
                  variant="outline"
                  className="text-primary font-bold border"
                >
                  # {tag}
                </Badge>
                </Link>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {post.githubLink && (
              <Button
                asChild
                variant="outline"
                className="border"
              >
                <a
                  href={post.githubLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                   Repository
                </a>
              </Button>
            )}
            {post.externalLink && (
              <Button
                variant="outline"
                asChild
                className="border"
              >
                <a
                  href={post.externalLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                   Live demo
          </a>
              </Button>
            )}
          </div>
        </div>

        {/* --- IMAGE SECTION --- */}
        <div className="lg:sticky lg:top-24 h-fit flex flex-col gap-3">
          <div className="relative aspect-16/10 w-full border bg-muted group">
            {mainImage && (
              <button
                type="button"
                aria-label="Open the image full size"
                onClick={() =>
                  setLightboxIndex(
                    Math.max(0, post.images.findIndex((img) => img.url === mainImage)),
                  )
                }
                className="absolute inset-0 z-10 cursor-zoom-in"
              />
            )}
            <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
            <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
            <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
            <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />

            {isImageLoading && (
              <Skeleton className="absolute inset-0 z-10" />
            )}
            {mainImage ? (
              <Image
                src={mainImage}
                alt={post.title}
                fill
                className={cn(
                  "object-cover ",
                  isImageLoading ? "opacity-0" : "opacity-100",
                )}
                priority
                onLoad={() => setIsImageLoading(false)}
              />
            ) : (
              <div className="h-full w-full flex items-center justify-center text-muted-foreground font-bold text-xs">
                No image available</div>
            )}
          </div>

          {post.images && post.images.length > 1 && (
            <div className="p-3 bg-card border">
              <div className="grid grid-cols-5 gap-3">
                {post.images.map((img) => {
                  const isActive = mainImage === img.url;
                  return (
                    <button
                      key={img.id}
                      onClick={() => {
                        if (!isActive) {
                          setIsImageLoading(true);
                          setSelectedImage(img.url);
                        }
                      }}
                      className={cn(
                        "relative aspect-square w-full overflow-hidden border  transition-all",
                        isActive
                          ? "border-primary scale-90 ring-4 ring-primary/10"
                          : "border-transparent opacity-40 hover:opacity-100",
                      )}
                    >
                      <Image
                        src={img.url}
                        alt="thumbnail"
                        fill
                        className="object-cover"
                        sizes="100px"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <Separator className="h-3" />

      {/* --- CONTENT AREA --- */}
      <PostContentArea content={post.content || ""} />

      <Separator className="h-0.5 border-dashed" />

      {/* --- DISCUSSIONS --- */}
      <div id="comments" className="w-full pb-24 flex flex-col gap-9">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold">Comments</h2>
          <Badge
            variant="outline"
            className="font-bold border"
          >
            {post.counts.comments} Comments
          </Badge>
        </div>

        {post.status === "published" ? (
          <CommentSection post={post} />
        ) : (
          <p className="border border-dashed p-6 text-center text-sm text-muted-foreground">
            Comments open once the post is published.
          </p>
        )}
      </div>
      <ImageLightbox
        images={post.images.map((img) => ({ url: img.url, alt: post.title }))}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        title={post.title}
      />
    </section>
  );
}
