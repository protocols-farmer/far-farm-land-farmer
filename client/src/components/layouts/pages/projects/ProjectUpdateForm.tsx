"use client";

import { formatLabel } from "@/lib/utils";

import React, { useState, useEffect } from "react";
import { useForm, useWatch, Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  createProjectUpdateSchema,
  updateProjectUpdateSchema,
  CreateProjectUpdateValues,
  UpdateProjectUpdateValues,
} from "@/lib/features/projectUpdate/projectUpdateSchema";

import {
  JOURNEY_CATEGORIES,
  type JourneyCategory,
  type JourneyEntry,
  type JourneyFields,
} from "@/lib/features/projectUpdate/journeyQueries";

import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/shared/DatePicker";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, X } from "lucide-react";
import NextImage from "next/image";
import { cn } from "@/lib/utils";

// Define a local type to track the removal flag in the form state
type ProjectFormValues = (
  | CreateProjectUpdateValues
  | UpdateProjectUpdateValues
) & {
  removeImage?: string;
};

/** Today in the user's own time zone, as YYYY-MM-DD. */
const todayAsDate = () => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

interface ProjectUpdateFormProps {
  mode: "create" | "edit";
  initialData?: JourneyEntry;
  onSubmit: (fields: JourneyFields) => void;
  isSubmitting: boolean;
  onCancel: () => void;
}

export default function ProjectUpdateForm({
  mode,
  initialData,
  onSubmit,
  isSubmitting,
  onCancel,
}: ProjectUpdateFormProps) {
  const currentSchema =
    mode === "create" ? createProjectUpdateSchema : updateProjectUpdateSchema;
  const [imagePreview, setImagePreview] = useState<string | null>(initialData?.image?.url ?? null);

  useEffect(() => {
    return () => {
      if (imagePreview?.startsWith("blob:")) {
        URL.revokeObjectURL(imagePreview);
      }
    };
  }, [imagePreview]);

  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(currentSchema as any) as Resolver<ProjectFormValues>,
    defaultValues: {
      version: initialData?.version || "",
      title: initialData?.title || "",
      description: initialData?.description || "",
      date: initialData ? initialData.date : todayAsDate(),
      category: initialData?.category || "FEATURE",
      linkUrl: initialData?.linkUrl || "",
      image: undefined,
      removeImage: "false",
    },
  });

  // Watchers for real-time counters
  const versionWatch = useWatch({ control: form.control, name: "version" }) || "";
  const titleWatch = useWatch({ control: form.control, name: "title" }) || "";
  const descWatch = useWatch({ control: form.control, name: "description" }) || "";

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
        version: initialData.version || "",
        title: initialData.title || "",
        description: initialData.description || "",
        date: initialData.date,
        category: initialData.category,
        linkUrl: initialData.linkUrl || "",
        image: undefined,
        removeImage: "false",
      });
    }
  }, [initialData, form]);

  const handleSubmit = (values: ProjectFormValues) => {
    const imageFile = values.image?.[0];
    const category = JOURNEY_CATEGORIES.find((cat) => cat === values.category);
    onSubmit({
      version: values.version || "",
      date: values.date || todayAsDate(),
      title: values.title || "",
      description: values.description || "",
      category: category ?? ("OTHER" satisfies JourneyCategory),
      linkUrl: values.linkUrl?.trim() || "",
      image: imageFile instanceof File ? imageFile : null,
      removeImage: values.removeImage === "true",
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Version Field */}
          <FormField
            control={form.control}
            name="version"
            render={({ field }) => (
              <FormItem>
                <div className="flex justify-between items-center">
                  <FormLabel>
                    Version{" "}
                    <span className="text-destructive font-bold">*</span>
                  </FormLabel>
                  <span
                    className={cn(
                      "text-xs font-bold",
                      versionWatch.length > 45
                        ? "text-destructive"
                        : "text-muted-foreground",
                    )}
                  >
                    {versionWatch.length} / 50
                  </span>
                </div>
                <FormControl>
                  <Input
                    placeholder="e.g., v1.2.0"
                    {...field}
                    className="border"
                  />
                </FormControl>
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />

          {/* Date Field */}
          <FormField
            control={form.control}
            name="date"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel htmlFor="project-update-date">
                  Log date <span className="text-destructive font-bold">*</span>
                </FormLabel>
                <DatePicker
                  id="project-update-date"
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  placeholder="Pick a log date"
                  aria-invalid={Boolean(fieldState.error)}
                />
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />
        </div>

        {/* Title Field */}
        <FormField
          control={form.control}
          name="title"
          render={({ field }) => (
            <FormItem>
              <div className="flex justify-between items-center">
                <FormLabel>
                  Headline <span className="text-destructive font-bold">*</span>
                </FormLabel>
                <span
                  className={cn(
                    "text-xs font-bold",
                    titleWatch.length > 240
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {titleWatch.length} / 255
                </span>
              </div>
              <FormControl>
                <Input
                  placeholder="What's the main update?"
                  {...field}
                  className="border"
                />
              </FormControl>
              <FormMessage className="text-xs font-bold" />
            </FormItem>
          )}
        />

        {/* Description Field */}
        <FormField
          control={form.control}
          name="description"
          render={({ field }) => (
            <FormItem>
              <div className="flex justify-between items-center">
                <FormLabel>
                  Description{" "}
                  <span className="text-destructive font-bold">*</span>
                </FormLabel>
                <span
                  className={cn(
                    "text-xs font-bold",
                    descWatch.length > 1900
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {descWatch.length.toLocaleString()} / 2,000
                </span>
              </div>
              <FormControl>
                <Textarea
                  placeholder="Describe the milestone or changes..."
                  className="min-h-30 border"
                  {...field}
                />
              </FormControl>
              <FormMessage className="text-xs font-bold" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="linkUrl"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Link (optional)</FormLabel>
              <FormControl>
                <Input
                  type="url"
                  inputMode="url"
                  placeholder="https://github.com/you/project/releases/tag/v1.0.0"
                  {...field}
                  value={field.value ?? ""}
                />
              </FormControl>
              <p className="text-xs text-muted-foreground">
                One GitHub link (commit, pull request, release) or any website.
              </p>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Category Field */}
          <FormField
            control={form.control}
            name="category"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Update type{" "}
       <span className="text-destructive font-bold">*</span>
                </FormLabel>
                <Select
                  onValueChange={field.onChange}
                  value={field.value}
                >
                  <FormControl>
                    <SelectTrigger className="border">
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {JOURNEY_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {formatLabel(cat)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage className="text-xs font-bold" />
              </FormItem>
            )}
          />

          {/* Image Upload Area */}
          <FormField
            control={form.control}
            name="image"
            render={({ field: { onChange, value, ...rest } }) => (
              <FormItem>
                <FormLabel className="flex items-center gap-2">
                   Visual proof (optional)</FormLabel>
                <div className="space-y-4">
                  {imagePreview && (
                    <div className="relative group aspect-video w-full border border-primary/40 bg-muted overflow-hidden">
                      <NextImage
                        src={imagePreview}
                        alt="Update preview"
                        fill
                        className="object-cover"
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
                          id="update-image-upload"
                          {...rest}
                        />
                        <label
                          htmlFor="update-image-upload"
                          className="flex items-center justify-center h-10 px-4 border border-dashed cursor-pointer hover:bg-muted transition-colors text-xs font-bold w-full"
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

        {/* Action Buttons */}
        <div className="flex justify-end gap-3 pt-6 border-t border-dashed">
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={isSubmitting}
            className="font-bold text-xs"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isSubmitting}
            className="font-bold text-xs px-8 h-11"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Processing
              </>
            ) : mode === "create" ? (
              "Add entry"
            ) : (
              "Save changes"
            )}
          </Button>
        </div>
      </form>
    </Form>
  );
}
