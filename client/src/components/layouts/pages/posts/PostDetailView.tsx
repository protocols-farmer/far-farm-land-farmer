//src/components/pages/posts/PostDetailView.tsx
"use client";

import { formatLabel } from "@/lib/utils";
import { getPostDate, usePost, useRecordPostView } from "@/lib/features/posts/postQueries";
import PostContentArea from "@/components/shared/PostContentArea";
import PostDraftBanner from "@/components/shared/PostDraftBanner";
import ImageLightbox from "@/components/shared/ImageLightbox";
import { useState } from "react";
import { isApiError } from "@/lib/api/client";
import { getTagHref } from "@/lib/utils/url";
import { AuthorAvatar, AuthorLink, authorName } from "@/components/shared/PostAuthor";
import Link from "next/link";
import Image from "next/image";
import { format } from "date-fns";

import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { Card, CardContent } from "@/components/ui/card";
import CommentSection from "./CommentSection";

export default function PostDetailView({ postId }: { postId: string }) {
  const { data: post, isLoading, isError, error } = usePost(postId);
  useRecordPostView(postId, post?.status === "published");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  if (isLoading) {
    return (
      <div className="container mx-auto max-w-3xl py-8 space-y-8">
        <div className="space-y-4">
          <Skeleton className="h-12 w-3/4" />
          <Skeleton className="h-6 w-1/2" />
        </div>
        <div className="flex items-center gap-4">
          <Skeleton className="h-12 w-12" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-[250px]" />
            <Skeleton className="h-4 w-[200px]" />
          </div>
        </div>
        <Skeleton className="h-[450px] w-full" />
        <div className="space-y-4 mt-8">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      </div>
    );
  }

  if (isError || !post) {
    const status = isApiError(error) ? error.status : 500;
    const title = status === 404 ? "Post not found" : "Couldn't load this post";
    const description =
      status === 404
        ? "The post you are looking for does not exist or may have been moved."
        : "An unexpected error occurred. Please try again later.";

    return (
      <div className="container mx-auto py-10">
        <Alert variant="destructive" className="max-w-xl mx-auto">
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>{description}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <article className="container mx-auto max-w-4xl py-8">
      <PostDraftBanner post={post} />
      {/* --- Post Header --- */}

      <div className="space-y-4">
        <Badge>{formatLabel(post.category)}</Badge>
        <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
          {post.title}
        </h1>
        <p className="text-xl text-muted-foreground">{post.description}</p>

        <div className="flex items-center gap-4 pt-4">
          <AuthorLink author={post.author}>
            <AuthorAvatar author={post.author} />
          </AuthorLink>
          <div className="text-left">
            <AuthorLink author={post.author} className="font-medium hover:underline">
              {authorName(post.author)}
            </AuthorLink>
            <p className="text-sm text-muted-foreground">
              {post.status === "draft" ? "Draft started" : "Posted on"}{" "}
              {format(new Date(getPostDate(post)), "MMMM d, yyyy")}
            </p>
          </div>
        </div>
      </div>

      {/* --- Image Carousel --- */}
      {post.images && post.images.length > 0 && (
        <div className="my-10">
          <Carousel className="w-full">
            <CarouselContent>
              {post.images.map((image, index) => (
                <CarouselItem key={image.id}>
                  <Card>
                    <CardContent className="relative flex aspect-video items-center justify-center p-0">
                      <button
                        type="button"
                        aria-label={`Open image ${index + 1} full size`}
                        onClick={() => setLightboxIndex(index)}
                        className="absolute inset-0 z-10 cursor-zoom-in"
                      />
                      <Image
                        src={image.url}
                        alt={`${post.title} - image ${index + 1}`}
                        fill
                        className="object-contain"
                        sizes="(max-width: 1024px) 100vw, 1024px"
                      />
                    </CardContent>
                  </Card>
                </CarouselItem>
              ))}
            </CarouselContent>
            <CarouselPrevious className="hidden sm:flex" />
            <CarouselNext className="hidden sm:flex" />
          </Carousel>
        </div>
      )}
      <Separator className="my-8" />

      <PostContentArea content={post.content || ""} />
      {/* --- Tags Footer --- */}
      {post.tags && post.tags.length > 0 && (
        <div className="mt-12">
          <h3 className="text-lg font-semibold mb-4">Tags</h3>
          <div className="flex flex-wrap gap-2">
            {post.tags.map((tag) => (
              <Link href={getTagHref(tag)} key={tag}>
                <Badge
                  variant="secondary"
                  className="hover:bg-primary hover:text-primary-foreground transition-colors"
                >
                  # {tag}
                </Badge>
              </Link>
            ))}
          </div>
        </div>
      )}
      {post.status === "published" ? (
        <CommentSection post={post} />
      ) : (
        <p className="mt-12 border border-dashed p-6 text-center text-sm text-muted-foreground">
          Comments open once the post is published.
        </p>
      )}
      <ImageLightbox
        images={(post.images ?? []).map((img) => ({ url: img.url, alt: post.title }))}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        title={post.title}
      />
    </article>
  );
}
