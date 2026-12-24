//src/components/pages/posts/CreatePost.tsx
//
// Create a post. Write / Preview tabs (the form stays mounted while previewing, so
// nothing is lost), then either:
//   * Save draft: saved privately, only the author sees it (publish it later), or
//   * Publish: public right away.
// What is typed is also kept in this browser while writing, so a refresh, a closed tab
// or a crash doesn't lose it (images can't be kept that way and must be picked again).
"use client";

import { formatLabel } from "@/lib/utils";

import { Page, PageHeader } from "@/components/shared/Page";
import React, { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useForm, SubmitHandler, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { formatDistanceToNow } from "date-fns";
import {
  POST_CATEGORIES,
  useCreatePost,
  type PostStatus,
} from "@/lib/features/posts/postQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import {
  createPostSchema,
  CreatePostFormValues,
} from "@/lib/features/posts/postSchema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ReactHashTags from "./ReactHashTags";
import RichTextEditor from "./RichTextEditor";
import ImageUploadWithCropper from "./ImageUploadWithCropper";
import PostPreview from "./PostPreview";
import FieldCounter from "@/components/shared/FieldCounter";
import { fieldErrorMessage, formErrorMessages } from "@/lib/utils/formErrors";
import { Eye, FileText, History, Loader2, PenLine, Send } from "lucide-react";

type WritingSnapshot = {
  title: string;
  description: string;
  content: string;
  category: string;
  postTags: string[];
  externalLink: string;
  githubLink: string;
  savedAt: string;
};

const writingKey = (userId: string) => `ffl:new-post:${userId}`;

const readSavedWriting = (userId: string): WritingSnapshot | null => {
  try {
    const raw = window.localStorage.getItem(writingKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WritingSnapshot>;
    if (typeof parsed.savedAt !== "string") return null;
    return {
      title: String(parsed.title ?? ""),
      description: String(parsed.description ?? ""),
      content: String(parsed.content ?? ""),
      category: String(parsed.category ?? ""),
      postTags: Array.isArray(parsed.postTags) ? parsed.postTags.map(String) : [],
      externalLink: String(parsed.externalLink ?? ""),
      githubLink: String(parsed.githubLink ?? ""),
      savedAt: parsed.savedAt,
    };
  } catch (err) {
    console.error("[CreatePost] Reading the kept writing failed", err);
    return null;
  }
};

const clearSavedWriting = (userId: string) => {
  try {
    window.localStorage.removeItem(writingKey(userId));
  } catch (err) {
    console.error("[CreatePost] Clearing the kept writing failed", err);
  }
};

const EMPTY_VALUES: CreatePostFormValues = {
  title: "",
  description: "",
  content: "",
  category: "" as unknown as CreatePostFormValues["category"],
  postTags: [],
  postImages: [],
  externalLink: "",
  githubLink: "",
};

export default function CreatePostPage() {
  const router = useRouter();
  const { data: currentUser } = useMe();
  const createPost = useCreatePost();
  const isLoading = createPost.isPending;
  const [formError, setFormError] = useState<string | null>(null);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [savingAs, setSavingAs] = useState<PostStatus | null>(null);
  const [savedAs, setSavedAs] = useState<PostStatus | null>(null);
  const [picturesUploading, setPicturesUploading] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    reset,
    getValues,
    formState: { errors },
  } = useForm<CreatePostFormValues>({
    resolver: zodResolver(createPostSchema) as any,
    mode: "onSubmit",
    defaultValues: EMPTY_VALUES,
  });

  const values = useWatch({ control });

  // ------------------------------------------------------------ kept writing
  const userId = currentUser?.id ?? null;
  // Writing from an earlier visit, offered back once; null when there is none.
  const [savedWriting, setSavedWriting] = useState<WritingSnapshot | null>(null);
  // Keeping starts once the writer chose what to do with the earlier writing.
  const [keepingReady, setKeepingReady] = useState(false);
  const checkedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!userId || checkedFor.current === userId) return;
    checkedFor.current = userId;
    const saved = readSavedWriting(userId);
    const hasText =
      saved !== null &&
      (saved.title.trim() !== "" || saved.description.trim() !== "" || saved.content !== "");
    // Reading browser storage can only happen after mounting.
    setSavedWriting(hasText ? saved : null);
    setKeepingReady(!hasText);
  }, [userId]);

  useEffect(() => {
    if (!userId || !keepingReady || savedAs !== null) return;
    const timer = window.setTimeout(() => {
      const current = getValues();
      const snapshot: WritingSnapshot = {
        title: current.title ?? "",
        description: current.description ?? "",
        content: current.content ?? "",
        category: (current.category as string) ?? "",
        postTags: current.postTags ?? [],
        externalLink: current.externalLink ?? "",
        githubLink: current.githubLink ?? "",
        savedAt: new Date().toISOString(),
      };
      const empty =
        snapshot.title.trim() === "" &&
        snapshot.description.trim() === "" &&
        snapshot.content === "" &&
        snapshot.postTags.length === 0;
      try {
        if (empty) window.localStorage.removeItem(writingKey(userId));
        else window.localStorage.setItem(writingKey(userId), JSON.stringify(snapshot));
      } catch (err) {
        console.error("[CreatePost] Keeping the writing failed", err);
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [values, userId, keepingReady, savedAs, getValues]);

  const restoreWriting = () => {
    if (!savedWriting) return;
    reset({
      ...EMPTY_VALUES,
      title: savedWriting.title,
      description: savedWriting.description,
      content: savedWriting.content,
      category: (POST_CATEGORIES as string[]).includes(savedWriting.category)
        ? (savedWriting.category as CreatePostFormValues["category"])
        : EMPTY_VALUES.category,
      postTags: savedWriting.postTags,
      externalLink: savedWriting.externalLink,
      githubLink: savedWriting.githubLink,
    });
    setSavedWriting(null);
    setKeepingReady(true);
  };

  const discardWriting = () => {
    if (userId) clearSavedWriting(userId);
    setSavedWriting(null);
    setKeepingReady(true);
  };

  // ------------------------------------------------------------ form

  const handleTagsChange = useCallback(
    (tags: string[]) => setValue("postTags", tags, { shouldValidate: true }),
    [setValue],
  );

  const handleImagesChange = useCallback(
    (files: File[]) => setValue("postImages", files, { shouldValidate: true }),
    [setValue],
  );

  const handleContentChange = useCallback(
    (content: string) => setValue("content", content, { shouldValidate: true }),
    [setValue],
  );

  const stableEmptyArray = useMemo(() => [], []);

  // Object URLs of the chosen images, for the preview (freed when they change).
  const previewImageFiles = values.postImages;
  const previewImageUrls = useMemo(
    () => (previewImageFiles ?? []).filter((f): f is File => f instanceof File).map((f) => URL.createObjectURL(f)),
    [previewImageFiles],
  );
  useEffect(() => () => previewImageUrls.forEach((url) => URL.revokeObjectURL(url)), [previewImageUrls]);

  const submitAs = (status: PostStatus): SubmitHandler<CreatePostFormValues> =>
    async (data) => {
      setFormError(null);
      setSavingAs(status);
      try {
        const post = await createPost.mutateAsync({
          fields: {
            category: data.category,
            title: data.title,
            description: data.description,
            content: data.content,
            tags: data.postTags,
            externalLink: data.externalLink ?? "",
            githubLink: data.githubLink ?? "",
          },
          images: data.postImages,
          status,
        });
        setSavedAs(status);
        if (userId) clearSavedWriting(userId);
        // Guides get their steps, projects their journey, from the post page.
        router.push(`/posts/${post.id}`);
      } catch (err: unknown) {
        setFormError(getErrorMessage(err, "Something went wrong while saving the post."));
      } finally {
        setSavingAs(null);
      }
    };

  // Showing the problems also when they were found while previewing.
  const onInvalid = () => setMode("write");

  if (!currentUser) {
    return (
      <div className="container mx-auto py-10 flex justify-center">
        <Card className="w-full max-w-md text-center p-8">
          <CardHeader>
            <CardTitle>Please log in</CardTitle>
            <CardDescription>
              Log in to create your next project.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="rounded-none">
              <Link href="/login">Log in</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const busy = isLoading || picturesUploading;

  return (
    <Page width="narrow">
      <PageHeader
        title="Create a post"
        description="Share a project, guide, blog post, resource or article. Save it as a draft to finish later, or publish it right away."
      />

      {savedWriting && (
        <Alert className="border-primary/40 bg-primary/5">
          <History className="h-4 w-4" />
          <AlertTitle className="font-bold">You have unfinished writing</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              &ldquo;{savedWriting.title.trim() || "Untitled"}&rdquo;, from{" "}
              {formatDistanceToNow(new Date(savedWriting.savedAt), { addSuffix: true })}. Images
              aren&apos;t kept and have to be added again.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={restoreWriting} className="font-bold">
                Continue writing
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={discardWriting} className="border font-bold">
                Start over
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      <Card className="p-4 sm:p-6">
        <Tabs value={mode} onValueChange={(value) => setMode(value as "write" | "preview")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="write" className="font-bold">
              <PenLine className="mr-1.5 h-4 w-4" /> Write
            </TabsTrigger>
            <TabsTrigger value="preview" className="font-bold">
              <Eye className="mr-1.5 h-4 w-4" /> Preview
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <form onSubmit={(e) => e.preventDefault()} className="space-y-8">
            {formError && (
              <Alert variant="destructive">
                <AlertTitle>Error</AlertTitle>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            {mode === "preview" && (
              <PostPreview
                category={(values.category as string) ?? ""}
                title={values.title ?? ""}
                description={values.description ?? ""}
                content={values.content ?? ""}
                tags={(values.postTags ?? []).filter((t): t is string => typeof t === "string")}
                imageUrls={previewImageUrls}
                author={{
                  id: currentUser.id,
                  username: currentUser.username,
                  displayName: currentUser.displayName,
                  avatarUrl: currentUser.avatarUrl,
                }}
                willBe="published"
              />
            )}

            {/* Hidden, not removed, while previewing: the editor keeps its state. */}
            <div className={mode === "preview" ? "hidden" : "space-y-8"}>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="title">Title</Label>
                <FieldCounter count={(values.title ?? "").length} max={150} />
              </div>
              <Input
                id="title"
                placeholder="A catchy headline..."
                {...register("title")}
              />
              {errors.title && (
                <p className="text-xs text-destructive">
                  {errors.title.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="description">Short description</Label>
                <FieldCounter count={(values.description ?? "").length} max={300} />
              </div>
              <Textarea
                id="description"
                placeholder="What is this about? just short description..."
                {...register("description")}
              />
              {errors.description && (
                <p className="text-xs text-destructive">
                  {errors.description.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-6">
              <div className="space-y-2">
                <Label htmlFor="category">Category</Label>
                <Controller
                  name="category"
                  control={control}
                  render={({ field }) => (
                    <Select
                      onValueChange={field.onChange}
                      value={field.value || undefined}
                    >
                      <SelectTrigger id="category">
                        <SelectValue placeholder="Select category" />
                      </SelectTrigger>
                      <SelectContent>
                        {POST_CATEGORIES.map((cat) => (
                          <SelectItem key={cat} value={cat}>
                            {formatLabel(cat)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.category && (
                  <p className="text-xs text-destructive">
                    {errors.category.message}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>Tags</Label>
                  <FieldCounter count={(values.postTags ?? []).length} max={10} unit="tags" />
                </div>
                <Controller
                  name="postTags"
                  control={control}
                  render={({ field }) => (
                    <ReactHashTags
                      onChange={handleTagsChange}
                      initialTags={field.value}
                    />
                  )}
                />
                {errors.postTags && (
                  <p className="text-xs text-destructive">
                    {fieldErrorMessage(errors.postTags)}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Post Images (must and Max 5)</Label>
              <Controller
                name="postImages"
                control={control}
                render={({ field }) => (
                  <ImageUploadWithCropper
                    value={field.value}
                    onChange={handleImagesChange}
                    existingImages={stableEmptyArray}
                    maxFiles={5}
                  />
                )}
              />
              {errors.postImages && (
                <p className="text-xs text-destructive">
                  {fieldErrorMessage(errors.postImages)}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Content</Label>
              <p className="text-xs text-muted-foreground">
                Paste Markdown or code and it is formatted for you. Paste or drop pictures
                straight into the text.
              </p>
              <Controller
                name="content"
                control={control}
                render={({ field }) => (
                  <RichTextEditor
                    onChange={handleContentChange}
                    initialContent={field.value}
                    allowImageUpload
                    maxCharacters={50000}
                    onUploadingChange={setPicturesUploading}
                  />
                )}
              />
              {errors.content && (
                <p className="text-xs text-destructive">
                  {errors.content.message}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="externalLink">External Link (optional)</Label>
                <Input
                  id="externalLink"
                  placeholder="https://..."
                  {...register("externalLink")}
                />
                {errors.externalLink && (
                  <p className="text-xs text-destructive">
                    {errors.externalLink.message}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="githubLink">GitHub Link (optional)</Label>
                <Input
                  id="githubLink"
                  placeholder="https://github.com/..."
                  {...register("githubLink")}
                />
                {errors.githubLink && (
                  <p className="text-xs text-destructive">
                    {errors.githubLink.message}
                  </p>
                )}
              </div>
            </div>
            </div>

            <Separator />

            {savedAs && (
              <Alert
                variant="default"
                className="border-primary/20 bg-primary/10 text-primary"
              >
                <AlertTitle className="font-bold">
                  {savedAs === "draft" ? "Draft saved" : "Post published"}
                </AlertTitle>
                <AlertDescription>
                  Taking you to your post...
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr]">
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={handleSubmit(submitAs("draft"), onInvalid)}
                  className="border font-bold"
                >
                  {savingAs === "draft" ? (
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  ) : (
                    <FileText className="mr-2 h-5 w-5" />
                  )}
                  {savingAs === "draft" ? "Saving..." : "Save draft"}
                </Button>
                <Button
                  type="button"
                  size="lg"
                  disabled={busy}
                  onClick={handleSubmit(submitAs("published"), onInvalid)}
                  className="font-bold"
                >
                  {savingAs === "published" ? (
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  ) : (
                    <Send className="mr-2 h-5 w-5" />
                  )}
                  {savingAs === "published" ? "Publishing..." : "Publish post"}
                </Button>
              </div>
              <p className="text-center text-xs text-muted-foreground">
                {picturesUploading
                  ? "Waiting for your pictures to finish uploading..."
                  : "A draft is only visible to you. Publishing makes it public, for good."}
              </p>
            </div>

            {Object.keys(errors).length > 0 && (
              <Alert
                variant="destructive"
                className="mt-6 border-destructive/50 bg-destructive/10 animate-in fade-in zoom-in duration-300"
              >
                <AlertTitle>
                  Please fix the following before saving:
                </AlertTitle>
                <AlertDescription>
                  <ul className="list-disc list-inside text-xs mt-2 space-y-1 font-medium">
                    {formErrorMessages(errors).map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
        </form>
      </Card>
    </Page>
  );
}
