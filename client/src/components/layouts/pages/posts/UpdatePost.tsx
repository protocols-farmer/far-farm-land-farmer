//src/components/pages/posts/UpdatePost.tsx
"use client";

import { formatLabel } from "@/lib/utils";

import { Page, PageHeader } from "@/components/shared/Page";
import React, { useState, useCallback, useEffect, useMemo } from "react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import { useForm, SubmitHandler, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  POST_CATEGORIES,
  usePost,
  useUpdatePost,
  type Post,
} from "@/lib/features/posts/postQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { canEditPost } from "@/lib/utils/postPermissions";

import {
  updatePostSchema,
  UpdatePostFormValues,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Eye, FileText, Loader2, PenLine, Save, Send } from "lucide-react";

import ReactHashTags from "./ReactHashTags";
import RichTextEditor from "./RichTextEditor";
import ImageUploadWithCropper, { type ExistingPostImage } from "./ImageUploadWithCropper";
import PostPreview from "./PostPreview";
import FieldCounter from "@/components/shared/FieldCounter";
import { fieldErrorMessage, formErrorMessages } from "@/lib/utils/formErrors";

const PageSkeleton = () => (
  <div className="container mx-auto max-w-3xl py-8 animate-pulse">
    <div className="h-8 bg-secondary w-1/4 mb-6" />
    <Card>
      <CardHeader>
        <div className="h-10 bg-secondary w-3/4" />
        <div className="h-6 bg-secondary w-1/2 mt-2" />
      </CardHeader>
      <Separator className="mb-6" />
      <CardContent className="space-y-8">
        {[...Array(6)].map((_, i) => (
          <div key={i} className="space-y-2">
            <div className="h-6 bg-secondary w-1/6" />
            <div className="h-10 bg-secondary" />
          </div>
        ))}
      </CardContent>
    </Card>
  </div>
);

export default function UpdatePostPage() {
  const params = useParams();
  const postId = typeof params.id === "string" ? params.id : undefined;
  const { data: currentUser } = useMe();

  const {
    data: postData,
    isLoading: isLoadingPost,
    isError,
  } = usePost(postId ?? "");

  if (isLoadingPost) return <PageSkeleton />;

  if (isError || !postData) {
    return (
      <div className="container mx-auto py-10 flex justify-center text-center">
        <Alert variant="destructive" className="max-w-md">
          <AlertTitle>Error fetching post</AlertTitle>
          <AlertDescription>
            Post not found.
            <Button variant="link" asChild className="block mt-2">
              <Link href="/">Return home</Link>
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!canEditPost(currentUser, postData)) {
    return (
      <div className="container mx-auto py-10 flex justify-center text-center">
        <Alert variant="destructive" className="max-w-md">
          <AlertTitle>Unauthorized</AlertTitle>
          <AlertDescription>
            Only the author can edit this post.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return <UpdatePostForm key={postData.id} postData={postData} />;
}

interface UpdatePostFormProps {
  postData: Post;
}

function UpdatePostForm({ postData }: UpdatePostFormProps) {
  const router = useRouter();
  const updatePost = useUpdatePost();
  const isUpdating = updatePost.isPending;
  const isSuccess = updatePost.isSuccess;
  const [formError, setFormError] = useState<string | null>(null);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [picturesUploading, setPicturesUploading] = useState(false);
  // Which button was used: "publish" saves AND publishes a draft.
  const [savingAction, setSavingAction] = useState<"save" | "publish" | null>(null);
  const [savedAction, setSavedAction] = useState<"save" | "publish" | null>(null);
  const isDraft = postData.status === "draft";

  const [retainedImages, setRetainedImages] = useState<ExistingPostImage[]>(
    postData.images,
  );

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm<UpdatePostFormValues>({
    resolver: zodResolver(updatePostSchema) as any,
    mode: "onSubmit",
    defaultValues: {
      title: postData.title,
      description: postData.description,
      content: postData.content,
      category: postData.category,
      postTags: postData.tags,
      postImages: [],
      retainedImages: postData.images.map((img) => img.url),
      externalLink: postData.externalLink || "",
      githubLink: postData.githubLink || "",
    },
  });

  const handleImagesChange = useCallback(
    (files: File[], retained: ExistingPostImage[]) => {
      setValue("postImages", files, { shouldValidate: true });
      setValue(
        "retainedImages",
        retained.map((img) => img.url),
        { shouldValidate: true },
      );
      setRetainedImages(retained);
    },
    [setValue],
  );

  const handleContentChange = useCallback(
    (content: string) => setValue("content", content, { shouldValidate: true }),
    [setValue],
  );

  const values = useWatch({ control });

  // Object URLs of the new images, for the preview (freed when they change).
  const newImageFiles = values.postImages;
  const newImageUrls = useMemo(
    () => (newImageFiles ?? []).filter((f): f is File => f instanceof File).map((f) => URL.createObjectURL(f)),
    [newImageFiles],
  );
  useEffect(() => () => newImageUrls.forEach((url) => URL.revokeObjectURL(url)), [newImageUrls]);

  const submitWith = (action: "save" | "publish"): SubmitHandler<UpdatePostFormValues> => async (data) => {
    setFormError(null);
    setSavingAction(action);
    try {
      const post = await updatePost.mutateAsync({
        postId: postData.id,
        fields: {
          category: data.category ?? postData.category,
          title: data.title ?? postData.title,
          description: data.description ?? postData.description,
          content: data.content ?? postData.content,
          tags: data.postTags ?? postData.tags,
          externalLink: data.externalLink ?? "",
          githubLink: data.githubLink ?? "",
        },
        keptImageIds: retainedImages.map((img) => img.id),
        newImages: data.postImages ?? [],
        publish: action === "publish",
      });
      setSavedAction(action);
      router.push(`/posts/${post.id}`);
    } catch (err: unknown) {
      setFormError(getErrorMessage(err, "Something went wrong while saving the post."));
    } finally {
      setSavingAction(null);
    }
  };

  // Showing the problems also when they were found while previewing.
  const onInvalid = () => setMode("write");
  const busy = isUpdating || picturesUploading;

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: `/posts/${postData.id}`, label: "Back to post" }}
        title={isDraft ? "Edit draft" : "Edit post"}
        description={
          isDraft
            ? "This post is a draft: only you can see it. Save your changes, or save and publish it."
            : undefined
        }
      />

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
                category={values.category ?? postData.category}
                title={values.title ?? ""}
                description={values.description ?? ""}
                content={values.content ?? ""}
                tags={(values.postTags ?? []).filter((t): t is string => typeof t === "string")}
                imageUrls={[...retainedImages.map((img) => img.url), ...newImageUrls]}
                author={postData.author}
                willBe={isDraft ? "draft" : "updated"}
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
                    <Select onValueChange={field.onChange} value={field.value}>
                      <SelectTrigger>
                        <SelectValue />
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
                      onChange={field.onChange}
                      initialTags={field.value || []}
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
              <Label>Post Images (Current & New) (must and Max 5)</Label>
              <Controller
                name="postImages"
                control={control}
                render={({ field }) => (
                  <ImageUploadWithCropper
                    existingImages={retainedImages}
                    value={(field.value || []).filter(
                      (i): i is File => i instanceof File,
                    )}
                    onChange={handleImagesChange}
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
              <Controller
                name="content"
                control={control}
                render={({ field }) => (
                  <RichTextEditor
                    onChange={handleContentChange}
                    initialContent={field.value || ""}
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
                <Input placeholder="https://example.com" id="externalLink" {...register("externalLink")} />
                {errors.externalLink && (
                  <p className="text-xs text-destructive">{errors.externalLink.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="githubLink">GitHub Link (optional)</Label>
                <Input placeholder="https://github.com/you/repo" id="githubLink" {...register("githubLink")} />
                {errors.githubLink && (
                  <p className="text-xs text-destructive">{errors.githubLink.message}</p>
                )}
              </div>
            </div>
            </div>

            <Separator />

            {isSuccess && (
              <Alert
                variant="default"
                className="border-primary/20 bg-primary/10 text-primary"
              >
                <AlertTitle className="font-bold">
                  {savedAction === "publish" ? "Post published" : "Changes saved"}
                </AlertTitle>
                <AlertDescription>
                  Taking you to your post...
                </AlertDescription>
              </Alert>
            )}

            {isDraft ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr]">
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    disabled={busy}
                    onClick={handleSubmit(submitWith("save"), onInvalid)}
                    className="border font-bold"
                  >
                    {savingAction === "save" ? (
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    ) : (
                      <FileText className="mr-2 h-5 w-5" />
                    )}
                    {savingAction === "save" ? "Saving..." : "Save draft"}
                  </Button>
                  <Button
                    type="button"
                    size="lg"
                    disabled={busy}
                    onClick={handleSubmit(submitWith("publish"), onInvalid)}
                    className="font-bold"
                  >
                    {savingAction === "publish" ? (
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    ) : (
                      <Send className="mr-2 h-5 w-5" />
                    )}
                    {savingAction === "publish" ? "Publishing..." : "Save and publish"}
                  </Button>
                </div>
                <p className="text-center text-xs text-muted-foreground">
                  {picturesUploading
                    ? "Waiting for your pictures to finish uploading..."
                    : "Publishing makes the post public, for good."}
                </p>
              </div>
            ) : (
              <Button
                type="button"
                size="lg"
                disabled={busy}
                onClick={handleSubmit(submitWith("save"), onInvalid)}
                className="w-full font-bold"
              >
                {isUpdating ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Saving...
                  </>
                ) : picturesUploading ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Waiting for pictures...
                  </>
                ) : (
                  <>
                    <Save className="mr-2 h-5 w-5" /> Save changes
                  </>
                )}
              </Button>
            )}
            {Object.keys(errors).length > 0 && (
              <Alert
                variant="destructive"
                className="mt-6 border-destructive/50 bg-destructive/10 animate-in fade-in zoom-in duration-300"
              >
                <AlertTitle>
                  Please fix the following errors to save:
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
