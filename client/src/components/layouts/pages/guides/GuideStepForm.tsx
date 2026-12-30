//src/components/pages/guides/GuideStepForm.tsx
"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch, Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  createGuideStepSchema,
  updateGuideStepSchema,
  CreateGuideStepValues,
} from "@/lib/features/guideSection/guideSchema";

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
import { Loader2 } from "lucide-react";
import RichTextEditor from "../posts/RichTextEditor";
import TiptapRenderer from "../posts/TiptapRenderer";
import { cn } from "@/lib/utils";

/** Characters a reader sees: the editor's HTML without its tags. */
const visibleLength = (html: string) => html.replace(/<[^>]*>/g, "").length;

interface GuideStepFormProps {
  mode: "create" | "edit";
  initialData?: { title?: string; description?: string; position?: number };
  onSubmit: (data: CreateGuideStepValues) => void;
  isSubmitting: boolean;
  onCancel?: () => void; // Optional now as we use router.back() by default
}

export default function GuideStepForm({
  mode,
  initialData,
  onSubmit,
  isSubmitting,
  onCancel,
}: GuideStepFormProps) {
  const router = useRouter();
  const currentSchema =
    mode === "create" ? createGuideStepSchema : updateGuideStepSchema;

  const [isPreviewing, setIsPreviewing] = useState(false);
  // Pictures dropped or pasted into the editor upload first; saving waits for them.
  const [isUploadingPictures, setIsUploadingPictures] = useState(false);
  const form = useForm<CreateGuideStepValues>({
    resolver: zodResolver(currentSchema) as Resolver<CreateGuideStepValues>,
    defaultValues: {
      title: initialData?.title || "",
      description: initialData?.description || "",
      position: initialData?.position || 1,
    },
  });

  const titleWatch = useWatch({ control: form.control, name: "title" }) || "";
  const descWatch = useWatch({ control: form.control, name: "description" }) || "";

  const handleCancel = () => {
    if (onCancel) {
      onCancel();
    } else {
      router.back();
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem className="md:col-span-3">
                <div className="flex justify-between items-center">
                  <FormLabel>
                    Step title{" "}
          <span className="text-destructive font-bold">
                      (Required)
                    </span>
                  </FormLabel>
                  <span
                    className={cn(
                      "text-xs font-bold transition-colors",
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
                    placeholder="e.g., Phase 01: Setup"
                    {...field}
                    className="border focus-visible:ring-0 focus-visible:border-primary transition-colors"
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
                  Position <span className="text-destructive font-bold">*</span>
                </FormLabel>
                <FormControl>
                  <Input placeholder="e.g. 1"
                    type="number"
                    min="1"
                    {...field}
                    className="border focus-visible:ring-0 focus-visible:border-primary"
                  />
                </FormControl>
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <div className="flex justify-between items-center">
                <FormLabel>
                  Description
</FormLabel>
                <span
                  className={cn(
                    "text-xs font-bold",
                    visibleLength(descWatch) > 900
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {visibleLength(descWatch)} / 1000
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
                      maxCharacters={1000}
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
            {!isUploadingPictures && (mode === "create" ? "Add step" : "Save changes")}
          </Button>
        </div>
      </form>
    </Form>
  );
}
