//src/components/pages/updates/UpdateForm.tsx
//
// Post or edit an update. The content is Markdown, with a Write / Preview switch. On
// edit, only the fields that changed are sent.
"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, Controller, useWatch, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Remarkable } from "remarkable";
import { linkify } from "remarkable/linkify";
import DOMPurify from "dompurify";
import toast from "react-hot-toast";
import { Eye, History, Loader2, Mail, PenLine, PlusCircle, Save } from "lucide-react";

import { createUpdateSchema, type CreateUpdateFormValues } from "@/lib/features/updates/updateSchema";
import {
  UPDATE_CATEGORIES,
  UPDATE_LIMITS as L,
  useCreateUpdate,
  useSendUpdateTestEmail,
  useEditUpdate,
  type AppUpdate,
  type UpdateFields,
} from "@/lib/features/updates/updateQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { formatLabel } from "@/lib/utils";
import { formErrorMessages } from "@/lib/utils/formErrors";
import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";

const md = new Remarkable({ html: false, typographer: true }).use(linkify);

export default function UpdateForm({ existingUpdate }: { existingUpdate?: AppUpdate }) {
  const router = useRouter();
  const createUpdate = useCreateUpdate();
  const editUpdate = useEditUpdate();
  const sendTestEmail = useSendUpdateTestEmail();
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [formError, setFormError] = useState<string | null>(null);

  const isEditMode = existingUpdate !== undefined;
  const isLoading = createUpdate.isPending || editUpdate.isPending;

  const initialValues = useMemo<CreateUpdateFormValues>(
    () => ({
      title: existingUpdate?.title ?? "",
      content: existingUpdate?.content ?? "",
      category: existingUpdate?.category ?? ("" as CreateUpdateFormValues["category"]),
      version: existingUpdate?.version ?? "",
    }),
    [existingUpdate],
  );

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<CreateUpdateFormValues>({
    resolver: zodResolver(createUpdateSchema),
    defaultValues: initialValues,
  });
  const values = useWatch({ control });

  const renderedPreview = useMemo(() => {
    const content = values.content ?? "";
    if (content.trim() === "") return "<p>Nothing to preview yet.</p>";
    return DOMPurify.sanitize(md.render(content));
  }, [values.content]);

  const showServerErrors = (error: unknown) => {
    if (isApiError(error)) {
      for (const [field, messages] of Object.entries(error.fields)) {
        const message = messages?.[0];
        if (message && (field === "title" || field === "content" || field === "category" || field === "version")) {
          setError(field, { type: "server", message });
        }
      }
    }
    setFormError(getErrorMessage(error, "Something went wrong while saving. Please try again."));
    setMode("write");
  };

  // The form as it is now (not saved), only to your own inbox.
  const onSendTest: SubmitHandler<CreateUpdateFormValues> = (data) => {
    sendTestEmail.mutate(data as UpdateFields, {
      onSuccess: (result) => toast.success(`Test email sent to ${result.sentTo}.`),
      onError: (error) => toast.error(getErrorMessage(error, "We couldn't send the test email. Please try again.")),
    });
  };

  const onSubmit: SubmitHandler<CreateUpdateFormValues> = async (data) => {
    setFormError(null);
    if (!isEditMode) {
      try {
        const created = await createUpdate.mutateAsync(data as UpdateFields);
        toast.success("Update published.");
        router.push(`/updates/${created.id}`);
      } catch (error) {
        showServerErrors(error);
      }
      return;
    }

    const changes: Partial<UpdateFields> = {};
    if (data.title !== initialValues.title) changes.title = data.title;
    if (data.content !== initialValues.content.trim()) changes.content = data.content;
    if (data.category !== initialValues.category) changes.category = data.category;
    // The API stores "1.2.0" as "v1.2.0": compare the way it is stored.
    const versionAsStored = data.version === "" ? "" : `v${data.version.replace(/^[vV]/, "")}`;
    if (versionAsStored !== initialValues.version) changes.version = data.version;

    if (Object.keys(changes).length === 0) {
      toast("Nothing changed.");
      router.push(`/updates/${existingUpdate.id}`);
      return;
    }
    try {
      await editUpdate.mutateAsync({ updateId: existingUpdate.id, changes });
      toast.success("Update saved.");
      router.push(`/updates/${existingUpdate.id}`);
    } catch (error) {
      showServerErrors(error);
    }
  };

  return (
    <Card className="p-4 sm:p-6">
      <form onSubmit={handleSubmit(onSubmit, () => setMode("write"))} className="space-y-8" noValidate>
        {formError && (
          <Alert variant="destructive">
            <AlertTitle className="font-bold">Couldn&apos;t save</AlertTitle>
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="title">Title</Label>
            <FieldCounter count={(values.title ?? "").length} max={L.titleMax} />
          </div>
          <Input id="title" maxLength={L.titleMax} placeholder="e.g. Release candidate 6" {...register("title")} />
          {errors.title && <p className="text-xs text-destructive">{errors.title.message}</p>}
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="category">Category</Label>
            <Controller
              name="category"
              control={control}
              render={({ field }) => (
                <Select value={field.value || undefined} onValueChange={field.onChange}>
                  <SelectTrigger id="category">
                    <SelectValue placeholder="Choose..." />
                  </SelectTrigger>
                  <SelectContent>
                    {UPDATE_CATEGORIES.map((category) => (
                      <SelectItem key={category} value={category}>
                        {formatLabel(category)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {errors.category && <p className="text-xs text-destructive">{errors.category.message}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="version">
                Version <span className="text-xs font-normal text-muted-foreground">(optional)</span>
              </Label>
              <FieldCounter count={(values.version ?? "").length} max={L.versionMax} />
            </div>
            <div className="relative">
              <History className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="version" maxLength={L.versionMax} placeholder="v1.0.0" className="pl-9" {...register("version")} />
            </div>
            <p className="text-xs text-muted-foreground">
              For app releases. The newest version shows in the header. Each version can only be used once.
            </p>
            {errors.version && <p className="text-xs text-destructive">{errors.version.message}</p>}
          </div>
        </div>

        <Separator />

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Label htmlFor="content">Content</Label>
              <FieldCounter count={(values.content ?? "").length} max={L.contentMax} />
            </div>
            <Tabs value={mode} onValueChange={(value) => setMode(value as "write" | "preview")}>
              <TabsList>
                <TabsTrigger value="write" className="text-xs font-bold">
                  <PenLine className="mr-1.5 h-3.5 w-3.5" /> Write
                </TabsTrigger>
                <TabsTrigger value="preview" className="text-xs font-bold">
                  <Eye className="mr-1.5 h-3.5 w-3.5" /> Preview
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <p className="text-xs text-muted-foreground">
            Markdown: ## for a heading, - for a list, **bold**, [a link](https://...).
          </p>

          <div className={mode === "preview" ? "hidden" : "block"}>
            <Textarea
              id="content"
              rows={15}
              maxLength={L.contentMax}
              placeholder="What changed, and why it matters..."
              className="resize-y p-4 text-sm"
              {...register("content")}
            />
          </div>
          {mode === "preview" && (
            <div
              className="prose prose-sm min-h-60 max-w-none border bg-background p-6 dark:prose-invert md:prose-base prose-headings:font-semibold"
              dangerouslySetInnerHTML={{ __html: renderedPreview }}
            />
          )}
          {errors.content && <p className="text-xs text-destructive">{errors.content.message}</p>}
        </div>

        {Object.keys(errors).length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>Please fix the following before saving:</AlertTitle>
            <AlertDescription>
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs font-medium">
                {formErrorMessages(errors).map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={sendTestEmail.isPending}
          onClick={handleSubmit(onSendTest, () => setMode("write"))}
        >
          {sendTestEmail.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
          Send me a test email
        </Button>

        <Button type="submit" size="lg" disabled={isLoading} className="w-full font-bold">
          {isLoading ? (
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          ) : isEditMode ? (
            <Save className="mr-2 h-5 w-5" />
          ) : (
            <PlusCircle className="mr-2 h-5 w-5" />
          )}
          {isLoading ? "Saving..." : isEditMode ? "Save changes" : "Publish update"}
        </Button>
      </form>
    </Card>
  );
}
