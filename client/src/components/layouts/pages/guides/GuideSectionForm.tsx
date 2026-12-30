//src/components/pages/guides/GuideSectionForm.tsx
"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch, Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  createGuideSectionSchema,
  updateGuideSectionSchema,
  CreateGuideSectionValues,
} from "@/lib/features/guideSection/guideSchema";
import type {
  GuideSection,
  SectionFields,
} from "@/lib/features/guideSection/guideQueries";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Loader2, X, Video } from "lucide-react";
import RichTextEditor from "../posts/RichTextEditor";
import TiptapRenderer from "../posts/TiptapRenderer";
import { cn } from "@/lib/utils";
import NextImage from "next/image";

type SectionFormValues = CreateGuideSectionValues & {
  removeImage?: string;
};

/** Characters a reader sees: the editor's HTML without its tags. */
const visibleLength = (html: string) => html.replace(/<[^>]*>/g, "").length;

interface GuideSectionFormProps {
  mode: "create" | "edit";
  initialData?: Partial<GuideSection>;
  onSubmit: (fields: SectionFields) => void;
  isSubmitting: boolean;
  onCancel?: () => void; // Optional now as we use router.back() by default
}

export default function GuideSectionForm({
  mode,
  initialData,
  onSubmit,
  isSubmitting,
  onCancel,
}: GuideSectionFormProps) {
  const router = useRouter();
  const currentSchema =
    mode === "create" ? createGuideSectionSchema : updateGuideSectionSchema;
  const [imagePreview, setImagePreview] = useState<string | null>(initialData?.image?.url ?? null);

  useEffect(() => {
    return () => {
      if (imagePreview?.startsWith("blob:")) {
        URL.revokeObjectURL(imagePreview);
      }
    };
  }, [imagePreview]);

  const [isPreviewing, setIsPreviewing] = useState(false);
  // Pictures dropped or pasted into the editor upload first; saving waits for them.
  const [isUploadingPictures, setIsUploadingPictures] = useState(false);
  const form = useForm<SectionFormValues>({
    resolver: zodResolver(currentSchema as any) as Resolver<SectionFormValues>,
    defaultValues: {
      title: initialData?.title || "",
      content: initialData?.content || "",
      position: initialData?.position || 1,
      videoUrl: initialData?.videoUrl || "",
      image: undefined,
      removeImage: "false",
    },
  });

  // New saved data (loaded, or saved again): show its picture. Done during render,
  // not in the effect below, so there is no extra render with the old picture.
  const [syncedInitialData, setSyncedInitialData] = useState(initialData);
  if (initialData !== syncedInitialData) {
    setSyncedInitialData(initialData);
    if (initialData) setImagePreview(initialData.image?.url ?? null);
  }

  // ...and put its values in the form.
  useEffect(() => {
    if (initialData) {
      form.reset({
        title: initialData.title || "",
        content: initialData.content || "",
        position: initialData.position || 1,
        videoUrl: initialData.videoUrl || "",
        image: undefined,
        removeImage: "false",
      });
    }
  }, [initialData, form]);

  const titleWatch = useWatch({ control: form.control, name: "title" }) || "";
  const contentWatch = useWatch({ control: form.control, name: "content" }) || "";

  const handleCancel = () => {
    if (onCancel) {
      onCancel();
    } else {
      router.back();
    }
  };

  const handleFormSubmit = (values: SectionFormValues) => {
    const file =
      values.image instanceof FileList ? values.image[0] : values.image;
    onSubmit({
      title: values.title || "",
      content: values.content || "",
      videoUrl: values.videoUrl || "",
      position: Number(values.position) || 1,
      image: file instanceof File ? file : null,
      removeImage: values.removeImage === "true",
    });
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(handleFormSubmit)}
        className="flex flex-col space-y-6"
      >
        {/* --- HEADER GRID --- */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem className="md:col-span-3">
                <div className="flex justify-between items-center">
                  <FormLabel>
                    Section heading
     </FormLabel>
                  <span
                    className={cn(
                      "text-xs font-bold",
                      titleWatch.length > 140
                        ? "text-destructive"
                        : "text-muted-foreground",
                    )}
                  >
                    {titleWatch.length} / 150
                  </span>
                </div>

                <FormControl>
                  <Input
                    placeholder="Optional heading..."
                    {...field}
                    className="border focus-visible:ring-0"
                  />
                </FormControl>

                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="position"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Position *
                </FormLabel>
                <FormControl>
                  <Input placeholder="e.g. 1"
                    type="number"
                    min="1"
                    {...field}
                    className="border focus-visible:ring-0"
                  />
                </FormControl>
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />
        </div>

        {/* --- MULTIMEDIA GRID --- */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <FormField
            control={form.control}
            name="videoUrl"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="flex items-center gap-2">
                   Video URL
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="YouTube link..."
                    {...field}
                    className="border focus-visible:ring-0"
                  />
                </FormControl>
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="image"
            render={({ field: { onChange, value, ...rest } }) => (
              <FormItem>
                <FormLabel className="flex items-center gap-2">
                   Image
                </FormLabel>

                <div className="space-y-3">
                  {imagePreview && (
                    <div className="relative group aspect-video w-full border border-primary/40 bg-muted overflow-hidden">
                      <NextImage
                        src={imagePreview}
                        alt="Image preview"
                        fill
                        className="object-cover transition-transform"
                      />
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <FormControl>
                      <div className="relative flex-1">
                        <Input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => {
                            const files = e.target.files;
                            const file = files?.[0];
                            if (files && file) {
                              onChange(files);
                              setImagePreview(URL.createObjectURL(file));
                              form.setValue("removeImage", "false");
                              void form.trigger("image");
                            }
                          }}
                          className="hidden"
                          id="section-image-upload"
                          {...rest}
                        />
                        <label
                          htmlFor="section-image-upload"
                          className="flex items-center justify-center h-10 px-4 border border-dashed cursor-pointer hover:bg-muted transition-colors text-xs font-bold"
                        >
                          {imagePreview ? "Replace image" : "Upload image"}
                        </label>
                      </div>
                    </FormControl>
                    {imagePreview && (
                      <Button
                        variant="outline"
                        size="icon"
                        type="button"
                        onClick={() => {
                          setImagePreview(null);
                          form.setValue("image", undefined);
                          form.setValue("removeImage", "true");
                        }}
                        className="border h-10 w-10 text-destructive border-destructive/20 hover:bg-destructive/5"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">JPG, PNG, or WebP · up to 8 MB.</p>
                </div>
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />
        </div>

        {/* --- CONTENT AREA --- */}
        <FormField
          control={form.control}
          name="content"
          render={({ field }) => (
            <FormItem className="flex flex-col">
              <div className="flex justify-between items-center">
                <FormLabel>
                  Content (required)</FormLabel>
                <span
                  className={cn(
                    "text-xs font-bold",
                    visibleLength(contentWatch) > 19500
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {visibleLength(contentWatch).toLocaleString()} / 20,000
                </span>
              </div>
              <FormControl>
                <div className="space-y-2">
                  <div className="flex justify-end gap-1" role="group" aria-label="Editor mode">
                    <Button
                      type="button"
                      size="sm"
                      variant={isPreviewing ? "ghost" : "secondary"}
                      aria-pressed={!isPreviewing}
                      onClick={() => setIsPreviewing(false)}
                      className="h-7 text-xs"
                    >
                      Write
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={isPreviewing ? "secondary" : "ghost"}
                      aria-pressed={isPreviewing}
                      onClick={() => setIsPreviewing(true)}
                      className="h-7 text-xs"
                    >
                      Preview
                    </Button>
                  </div>
                  <div
                    className={cn(
                      "border p-1 bg-muted/5 h-113 overflow-hidden focus-within:border-primary transition-colors",
                      isPreviewing && "hidden",
                    )}
                  >
                    <RichTextEditor
                      initialContent={field.value}
                      onChange={field.onChange}
                      maxCharacters={20000}
                      allowImageUpload
                      onUploadingChange={setIsUploadingPictures}
                      showCharacterCount={false}
                      minHeightClassName="min-h-[260px]"
                    />
                  </div>
                  {isPreviewing && (
                    <div className="border bg-background p-4 h-113 overflow-y-auto custom-scrollbar">
                      {field.value ? (
                        <TiptapRenderer content={field.value} />
                      ) : (
                        <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>
                      )}
                    </div>
                  )}
                </div>
              </FormControl>
              <FormMessage className="text-xs font-bold" />
            </FormItem>
          )}
        />

        <div className="sticky -bottom-6 bg-card flex justify-end gap-3 pt-6 pb-2 border-t border-dashed mt-6 z-10">
          <Button
            type="button"
            variant="ghost"
            onClick={handleCancel}
            disabled={isSubmitting}
            className="font-bold text-xs"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isSubmitting || isUploadingPictures}
            className="font-bold text-xs px-8 h-11"
          >
            {(isSubmitting || isUploadingPictures) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isUploadingPictures ? "Uploading pictures..." : null}
            {!isUploadingPictures && (mode === "create" ? "Add section" : "Save section")}
          </Button>
        </div>
      </form>
    </Form>
  );
}
