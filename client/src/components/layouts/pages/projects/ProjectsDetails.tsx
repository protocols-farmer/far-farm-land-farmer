//src/components/pages/projects/ProjectsDetails.tsx
"use client";

import React, { useState, useMemo, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import toast from "react-hot-toast";

// --- HOOKS & API ---
import {
  usePost,
  useRecordPostView,
  useDeletePost,
  getPostDate,
} from "@/lib/features/posts/postQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import {
  canDeletePost,
  canEditPost,
  canManagePostParts,
} from "@/lib/utils/postPermissions";
import { getTagHref } from "@/lib/utils/url";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";

// --- MODULAR COMPONENTS ---
import ProjectJourneyTab from "./ProjectJourneyTab";
import ProjectInteractionHub from "./ProjectInteractionHub";
import GitHubPulseCard from "./GitHubPulseCard";
import CommentSection from "../posts/CommentSection";
import PostContentArea from "@/components/shared/PostContentArea";
import ImageLightbox from "@/components/shared/ImageLightbox";
import PostDraftBanner from "@/components/shared/PostDraftBanner";
import { readingMinutes } from "@/lib/utils/readingTime";
import { FlourishOrnate } from "@/components/shared/flourishes";

// --- UI COMPONENTS ---
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Edit, Loader2, MoreHorizontal } from "lucide-react";
import { ChevronLeft } from "lucide-react";
import { cn, formatLabel } from "@/lib/utils";

export default function ProjectsDetails({ postId }: { postId: string }) {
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
      toast.success("Project deleted.");
      router.push("/posts?category=PROJECT");
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete the project."));
    }
  };

  if (isLoading)
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="animate-pulse text-xs font-bold text-muted-foreground">
          Fetching project...</p>
      </div>
    );

  if (isError || !post)
    return (
      <div className="container py-20">
        <Alert
          variant="destructive"
          className="mx-auto max-w-xl border"
        >
          <AlertTitle className="font-bold">Project not found</AlertTitle>
          <AlertDescription className="font-medium">
            The requested project journey could not be found.
          </AlertDescription>
        </Alert>
      </div>
    );

  const isAuthor = canManagePostParts(me, post);
  const canEdit = canEditPost(me, post);
  const canDelete = canDeletePost(me, post);

  return (
    <section className="space-y-10 max-w-6xl mx-auto">
      <PostDraftBanner post={post} />
      {/* --- INTRO SECTION --- */}
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
        <div className="flex flex-col space-y-6">
          <header className="space-y-4">
            <Link
              href="/posts?category=PROJECT"
              className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="h-4 w-4" />
              All projects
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
                    {post.status === "draft" ? "Draft started" : "Posted"}{" "}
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

            <p className="break-words text-lg text-muted-foreground">
              {post.description}
            </p>

            {(canEdit || canDelete) && (
              <div className="flex items-center gap-3">
                {canEdit && (
                  <Button
                    asChild
                    variant="outline"
                    className="flex-1 font-bold border"
                  >
                    <Link href={`/posts/${post.id}/update`}>
                       Edit project
           </Link>
                  </Button>
                )}

                {canDelete && (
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
                             Delete project
               </DropdownMenuItem>
                        </AlertDialogTrigger>
                      </DropdownMenuContent>
                    </DropdownMenu>
  
                    <AlertDialogContent className="border">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="font-bold text-2xl">
                          Delete this project?
      </AlertDialogTitle>
                        <AlertDialogDescription className="font-medium">
                          This will permanently remove this project and its
                          journey for good.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel className="cursor-pointer font-bold border">
                          Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                          onClick={handleDelete}
                          className="bg-destructive text-foreground cursor-pointer font-bold hover:bg-destructive/90 border"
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

          {post.status === "published" && <ProjectInteractionHub post={post} />}

          <div className="space-y-3">
            <h3 className="font-bold text-primary flex items-center gap-2 text-xs">
              Tech stack
            </h3>
            <div className="flex flex-wrap gap-2">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {post.githubLink ? (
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
                   GitHub repo
        </a>
              </Button>
            ) : null}
            {post.externalLink ? (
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
            ) : null}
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
                  "object-cover transition-opacity duration-500",
                  isImageLoading ? "opacity-0" : "opacity-100",
                )}
                priority
                onLoad={() => setIsImageLoading(false)}
              />
            ) : (
              <div className="h-full w-full flex items-center justify-center text-muted-foreground font-bold text-xs">
                Project visual missing</div>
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
                          ? "border-primary scale-90"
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

      {/* --- CONTENT TABS --- */}
      <Tabs defaultValue="overview" className="w-full space-y-8">
        <TabsList className="grid w-full grid-cols-3 h-12 border p-1">
          <TabsTrigger
            value="overview"
            className="font-bold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
             Overview
          </TabsTrigger>
          <TabsTrigger
            value="journey"
            className="font-bold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
             Journey
          </TabsTrigger>
          <TabsTrigger
            value="comments"
            className="font-bold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
             Feed (
            {post.counts.comments})
          </TabsTrigger>
        </TabsList>

        <TabsContent
          value="overview"
          className="mt-0 space-y-10 focus-visible:ring-0"
        >
          <PostContentArea content={post.content || ""} />

          {post.githubLink && (
            <div className="space-y-4">
              <h3 className="text-xl font-bold flex items-center gap-2">
                Repository</h3>
              <div className="border p-1 bg-card">
                <GitHubPulseCard githubUrl={post.githubLink} />
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="journey" className="mt-0 focus-visible:ring-0">
          <ProjectJourneyTab post={post} isAuthor={isAuthor} />
        </TabsContent>

        <TabsContent value="comments" className="mt-0 focus-visible:ring-0">
          <div className="pb-24 flex flex-col gap-9">
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold">Discussions</h2>
              <Badge
                variant="outline"
                className="font-bold border"
              >
                {post.counts.comments} Logs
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
        </TabsContent>
      </Tabs>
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
