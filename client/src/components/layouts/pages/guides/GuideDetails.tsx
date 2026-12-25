//src/components/pages/guides/GuideDetails.tsx
"use client";

import React, { useEffect, useState, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import toast from "react-hot-toast";

// API & State
import {
  usePost,
  useRecordPostView,
  useDeletePost,
} from "@/lib/features/posts/postQueries";
import {
  useDeleteSection,
  useDeleteStep,
  useGuideOutline,
  useGuideStep,
} from "@/lib/features/guideSection/guideQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import {
  canDeletePost,
  canEditPost,
  canManagePostParts,
} from "@/lib/utils/postPermissions";

// Components
import GuideSidebar from "./GuideSidebar";
import GuideContentStage from "./GuideContentStage";
import GuideNavigation from "./GuideNavigation";
import GuideMobileCurriculum from "./GuideMobileSidebar";
import GuideStepItem from "./GuideStepItem";
import CommentSection from "../posts/CommentSection";
import GuideInteractionHub from "./GuideInteractionHub";


// UI
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Menu, Settings2, CircleChevronLeft, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Separator } from "@/components/ui/separator";
import PostContentArea from "@/components/shared/PostContentArea";
import PostDraftBanner from "@/components/shared/PostDraftBanner";
import { FlourishOrnate } from "@/components/shared/flourishes";

const FALLBACK_IMAGE = "/images/background.webp";

export default function GuideDetails({ postId }: { postId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: me } = useMe();

  const { data: post, isLoading, isError } = usePost(postId);
  const { data: steps = [], isError: isOutlineError, refetch: refetchOutline } =
    useGuideOutline(postId);

  const deletePost = useDeletePost();
  const deleteGuideStep = useDeleteStep(postId);
  const deleteGuideSection = useDeleteSection(postId);
  useRecordPostView(postId, post?.status === "published");

  const [activeStepId, setActiveStepId] = useState<string>("overview");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "step"; stepId: string }
    | { kind: "section"; stepId: string; sectionId: string }
    | null
  >(null);

  // The URL names a step (?activeStepId=): open it. Done during render, each time the
  // URL changes, so there is no extra render on the previous step.
  const [syncedSearchParams, setSyncedSearchParams] = useState<typeof searchParams | null>(null);
  if (searchParams !== syncedSearchParams) {
    setSyncedSearchParams(searchParams);
    const stepParam = searchParams.get("activeStepId");
    if (stepParam) setActiveStepId(stepParam);
  }

  // ...and scroll to the section it names (?sectionId=).
  useEffect(() => {
    const stepParam = searchParams.get("activeStepId");
    const sectionParam = searchParams.get("sectionId");

    if (stepParam) {
      if (sectionParam) {
        // Delay scroll slightly to ensure the step content has finished mounting/animating
        const timer = setTimeout(() => {
          const element = document.getElementById(sectionParam);
          if (element) {
            element.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }, 600);
        return () => clearTimeout(timer);
      }
    }
  }, [searchParams]);

  // Gallery & Image State
  const [selectedImage, setSelectedImage] = useState<string | undefined>();
  const [isMainLoading, setIsMainLoading] = useState(true);
  const [imageError, setImageError] = useState(false);

  const mainImage = selectedImage || post?.images?.[0]?.url;

  const isAuthor = post ? canManagePostParts(me, post) : false;
  const canEdit = post ? canEditPost(me, post) : false;
  const canDelete = post ? canDeletePost(me, post) : false;

  const currentStep = useMemo(
    () => steps.find((s) => s.id === activeStepId),
    [steps, activeStepId],
  );

  const currentStepIndex = useMemo(
    () => steps.findIndex((s) => s.id === activeStepId),
    [steps, activeStepId],
  );

  // Only the open step is loaded in full (description and sections).
  const {
    data: fullStep,
    isLoading: isStepLoading,
    isError: isStepError,
    refetch: refetchStep,
  } = useGuideStep(postId, activeStepId === "overview" ? null : activeStepId);

  const handleStepChange = (id: string) => {
    if (id === activeStepId) {
      setIsMobileNavOpen(false);
      return;
    }
    setActiveStepId(id);
    setSelectedImage(undefined);
    setImageError(false);
    setIsMainLoading(true);
    setIsMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleMainDelete = async () => {
    try {
      await deletePost.mutateAsync(postId);
      toast.success("Guide deleted.");
      router.push("/posts?category=GUIDE");
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete the guide."));
    }
  };

  const handleDeleteStep = async (stepId: string) => {
    try {
      await deleteGuideStep.mutateAsync(stepId);
      setActiveStepId("overview");
      router.replace(`/posts/${postId}`, { scroll: false });
      toast.success("Step removed.");
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete the step."));
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    if (target.kind === "step") {
      await handleDeleteStep(target.stepId);
      return;
    }
    toast
      .promise(
        deleteGuideSection.mutateAsync({
          stepId: target.stepId,
          sectionId: target.sectionId,
        }),
        {
          loading: "Deleting section...",
          success: "Section removed.",
          error: (err) =>
            getErrorMessage(err, "Couldn't delete the section."),
        },
      )
      .catch(() => {
        // toast.promise already showed the error.
      });
  };

  if (isLoading)
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="animate-pulse text-xs font-bold text-muted-foreground">
          Loading guide...</p>
      </div>
    );

  if (isError || !post)
    return (
      <div className="container py-20">
        <Card className="max-w-md mx-auto border">
          <CardContent className="pt-10 pb-10 text-center space-y-4">
            <h2 className="text-xl font-bold">Guide not found</h2>
            <p className="text-sm text-muted-foreground">
              This content may have been moved or archived.
            </p>
            <Button
              variant="outline"
              asChild
              className="font-bold border"
            >
              <Link href="/posts?category=GUIDE">Return to guides</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );

  const HeaderActions = (canEdit || canDelete) && activeStepId === "overview" && (
    <AlertDialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 border"
            aria-label="Guide options"
          >
            <Settings2 className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="border"
        >
          {canEdit && (
            <DropdownMenuItem asChild className="font-bold cursor-pointer">
              <Link href={`/posts/${post.id}/update`}>Edit details</Link>
            </DropdownMenuItem>
          )}
          {canDelete && (
            <AlertDialogTrigger asChild>
              <DropdownMenuItem className="font-bold text-destructive focus:text-destructive cursor-pointer">
                Delete guide
              </DropdownMenuItem>
            </AlertDialogTrigger>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialogContent className="border">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-xl font-bold">
            Confirm deletion</AlertDialogTitle>
          <AlertDialogDescription>
            This will permanently delete the guide and all its steps.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="mt-4">
          <AlertDialogCancel className="font-bold border">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={handleMainDelete}
            className="font-bold bg-destructive text-primary hover:bg-destructive/90 border"
          >
            Confirm delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return (
    <div className="min-h-screen bg-background flex flex-col lg:flex-row relative max-w-6xl mx-auto">
      <GuideMobileCurriculum
        isOpen={isMobileNavOpen}
        onClose={() => setIsMobileNavOpen(false)}
        post={post}
        steps={steps}
        activeStepId={activeStepId}
        onStepChange={handleStepChange}
        isAuthor={isAuthor}
      />

      <aside className="hidden lg:block w-80 border-r border-border bg-card sticky top-0 h-screen">
        <GuideSidebar
          post={post}
          steps={steps}
          activeStepId={activeStepId}
          onStepChange={handleStepChange}
          isAuthor={isAuthor}
          onAddStep={() => router.push(`/posts/${postId}/steps/create`)}
        />
      </aside>

      <main className="flex-1 flex flex-col max-w-5xl mx-auto min-w-0">
        <header className="lg:hidden sticky top-0 z-30 bg-background border-b flex items-center justify-between p-4 w-full">
          <div className="flex items-center gap-3">
            <span className="font-bold truncate max-w-50">
              {activeStepId === "overview" ? "Overview" : currentStep?.title}
            </span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsMobileNavOpen(true)}
            aria-label="Open guide contents"
          >
            <Menu className="h-6 w-6" />
          </Button>
        </header>

        <div className="flex-1 p-4 md:p-8 lg:p-10 overflow-y-auto space-y-10">
          <PostDraftBanner post={post} />
          <div className="space-y-4">
            <Button
              variant="outline"
              asChild
              className="font-bold border h-9 px-4"
            >
              <Link href="/posts?category=GUIDE" className="flex items-center gap-2">
                <CircleChevronLeft className="h-4 w-4" />
                <span>Return to guides</span>
              </Link>
            </Button>

            <GuideContentStage
              post={post}
              title={
                activeStepId === "overview"
                  ? post.title
                  : currentStep?.title || ""
              }
              isOverview={activeStepId === "overview"}
              actions={HeaderActions}
            >
              {activeStepId === "overview" ? (
                <div className="space-y-10">
                  {post.images && post.images.length > 0 && (
                    <div className="space-y-4">
                      <div className="relative aspect-16/10 w-full border bg-muted group">
                        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
                        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
                        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
                        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />

                        {isMainLoading && (
                          <Skeleton className="absolute inset-0 z-10" />
                        )}

                        {mainImage || !imageError ? (
                          <Image
                            key={`${activeStepId}-${mainImage}`}
                            src={
                              imageError
                                ? FALLBACK_IMAGE
                                : mainImage || FALLBACK_IMAGE
                            }
                            alt={post.title}
                            fill
                            className={cn(
                              "object-cover transition-opacity duration-500",
                              isMainLoading ? "opacity-0" : "opacity-100",
                            )}
                            priority
                            onLoad={() => setIsMainLoading(false)}
                            onError={() => {
                              setImageError(true);
                              setIsMainLoading(false);
                            }}
                          />
                        ) : (
                          <div className="h-full w-full flex items-center justify-center text-muted-foreground font-bold text-xs bg-muted/20">
                            No image available
          </div>
                        )}
                      </div>

                      {post.images.length > 1 && (
                        <div className="p-3 bg-card border">
                          <div className="grid grid-cols-5 gap-3">
                            {post.images.map((img) => {
                              const isSelected = mainImage === img.url;
                              return (
                                <button
                                  key={img.id}
                                  onClick={() => {
                                    if (!isSelected) {
                                      setIsMainLoading(true);
                                      setSelectedImage(img.url);
                                    }
                                  }}
                                  className={cn(
                                    "relative aspect-square border  ",
                                    isSelected
                                      ? "border-primary opacity-100 scale-95"
                                      : "border-transparent opacity-50 hover:opacity-100",
                                  )}
                                >
                                  <Image
                                    src={img.url}
                                    alt="thumbnail"
                                    fill
                                    sizes="100px"
                                    className="object-cover"
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <PostContentArea content={post.content || ""} />
                </div>
              ) : (
                <div className="animate-in fade-in duration-500">
                  {isStepLoading && (
                    <div className="space-y-6">
                      <Skeleton className="h-6 w-1/3" />
                      <Skeleton className="h-24 w-full" />
                      <Skeleton className="h-48 w-full" />
                    </div>
                  )}
                  {isStepError && (
                    <div className="flex flex-col items-center gap-3 py-12 text-center">
                      <p className="text-sm font-medium text-muted-foreground">
                        We couldn&apos;t load this step.
                      </p>
                      <Button variant="outline" size="sm" onClick={() => refetchStep()}>
                        Try again
                      </Button>
                    </div>
                  )}
                  {fullStep && (
                    <GuideStepItem
                      step={fullStep}
                      index={currentStepIndex}
                      isAuthor={isAuthor}
                      postId={postId}
                      onDeleteStep={() =>
                        setPendingDelete({ kind: "step", stepId: fullStep.id })
                      }
                      onDeleteSection={(sectionId) =>
                        setPendingDelete({
                          kind: "section",
                          stepId: fullStep.id,
                          sectionId,
                        })
                      }
                    />
                  )}
                </div>
              )}
            </GuideContentStage>
          </div>

          {isOutlineError && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-dashed p-4">
              <p className="text-sm text-muted-foreground">
                We couldn&apos;t load the steps of this guide.
              </p>
              <Button variant="outline" size="sm" onClick={() => refetchOutline()}>
                Try again
              </Button>
            </div>
          )}

          <GuideNavigation
            steps={steps}
            activeStepId={activeStepId}
            onNavigate={handleStepChange}
          />

          <Separator className="h-0.5 border-dashed" />

          <div className="space-y-8">
            {post.status === "published" && <GuideInteractionHub post={post} />}

            {(post.githubLink || post.externalLink) && (
              <div className="border p-6 bg-card space-y-4">
                <h3 className="font-bold text-primary flex items-center gap-2">
                  Technical resources</h3>
                <div className="flex flex-wrap gap-3">
                  {post.githubLink && (
                    <Button
                      asChild
                      variant="outline"
                      className="font-bold border"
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
                      asChild
                      variant="outline"
                      className="font-bold border"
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
            )}
          </div>

          <Separator className="h-0.5 border-dashed" />

          <div id="discussions" className="pb-20 space-y-8">
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold">Comments</h2>
              <Badge
                variant="outline"
                className="font-bold border"
              >
                {post.counts.comments}
              </Badge>
            </div>
            {post.status === "published" ? (
              <CommentSection post={post} />
            ) : (
              <p className="border border-dashed p-6 text-center text-sm text-muted-foreground">
                Comments open once the guide is published.
              </p>
            )}
          </div>
        </div>
      </main>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDelete?.kind === "step"
                ? "Delete this step?"
                : "Delete this section?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.kind === "step"
                ? "This deletes the step and all of its sections. You can't undo this."
                : "This deletes the section for good. You can't undo this."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleConfirmDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
