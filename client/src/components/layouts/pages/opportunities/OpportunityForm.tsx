// src/components/layouts/pages/opportunities/OpportunityForm.tsx
//
// Post or edit an opportunity. Write / Preview tabs (the form stays mounted while
// previewing). On edit, only the fields that changed are sent: for a member, changing
// the details of a published opportunity sends it back for review, and changing only
// the closing date doesn't.
"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { Eye, ImagePlus, Loader2, PenLine, Plus, Save, Send, Trash2, X } from "lucide-react";
import {
  EMPLOYMENT_TYPES,
  LOGO_TYPES,
  OPPORTUNITY_LIMITS as L,
  SALARY_PERIODS,
  WORK_MODES,
  formatWorkMode,
  useCreateOpportunity,
  useUpdateOpportunity,
  utcDateInDays,
  type Opportunity,
  type OpportunityChanges,
  type OpportunityFields,
  type SalaryPeriod,
} from "@/lib/features/opportunities/opportunityQueries";
import {
  makeOpportunityFormSchema,
  visibleTextLength,
  type OpportunityFormValues,
} from "@/lib/features/opportunities/opportunitySchema";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { fieldErrorMessage, formErrorMessages } from "@/lib/utils/formErrors";
import { formatLabel } from "@/lib/utils";
import FieldCounter from "@/components/shared/FieldCounter";
import { DatePicker } from "@/components/shared/DatePicker";
import RichTextEditor from "../posts/RichTextEditor";
import ReactHashTags from "../posts/ReactHashTags";
import OpportunityView, { CompanyLogo } from "./OpportunityView";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const PERIOD_LABELS: Record<SalaryPeriod, string> = {
  HOUR: "Per hour",
  DAY: "Per day",
  WEEK: "Per week",
  MONTH: "Per month",
  YEAR: "Per year",
};

/** The form's values for an opportunity that already exists (or an empty form). */
const valuesFrom = (opportunity: Opportunity | undefined): OpportunityFormValues => ({
  title: opportunity?.title ?? "",
  companyName: opportunity?.companyName ?? "",
  companyWebsite: opportunity?.companyWebsite ?? "",
  location: opportunity?.location ?? "",
  employmentType: opportunity?.employmentType ?? ("" as OpportunityFormValues["employmentType"]),
  workMode: opportunity?.workMode ?? ("" as OpportunityFormValues["workMode"]),
  salaryMin: opportunity?.salary ? String(opportunity.salary.min) : "",
  salaryMax: opportunity?.salary?.max != null ? String(opportunity.salary.max) : "",
  salaryCurrency: opportunity?.salary?.currency ?? "",
  salaryPeriod: opportunity?.salary?.period ?? "",
  description: opportunity?.description ?? "",
  responsibilities: opportunity?.responsibilities ?? [],
  qualifications: opportunity?.qualifications ?? [],
  applyUrl: opportunity?.applyUrl ?? "",
  applyEmail: opportunity?.applyEmail ?? "",
  tags: opportunity?.tags ?? [],
  closesAt: opportunity ? opportunity.closesAt.slice(0, 10) : utcDateInDays(L.closesInDefaultDays),
});

const toFields = (values: OpportunityFormValues): OpportunityFields => ({
  title: values.title,
  companyName: values.companyName,
  companyWebsite: values.companyWebsite,
  location: values.location,
  employmentType: values.employmentType,
  workMode: values.workMode,
  salaryMin: values.salaryMin,
  salaryMax: values.salaryMax,
  salaryCurrency: values.salaryCurrency,
  salaryPeriod: values.salaryPeriod,
  description: values.description,
  responsibilities: values.responsibilities,
  qualifications: values.qualifications,
  applyUrl: values.applyUrl,
  applyEmail: values.applyEmail,
  tags: values.tags,
  closesAt: values.closesAt,
});

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((item, index) => item.trim() === (b[index] ?? "").trim());

const sameTags = (a: string[], b: string[]) =>
  sameList(
    a.map((tag) => tag.toLowerCase()).sort(),
    b.map((tag) => tag.toLowerCase()).sort(),
  );

/** Only what differs from the opportunity as it was loaded. */
const changesBetween = (
  before: OpportunityFormValues,
  after: OpportunityFormValues,
): OpportunityChanges => {
  const changes: OpportunityChanges = {};
  const textFields = [
    "title",
    "companyName",
    "companyWebsite",
    "location",
    "applyUrl",
    "applyEmail",
    "closesAt",
  ] as const;
  for (const field of textFields) {
    if (before[field].trim() !== after[field].trim()) changes[field] = after[field];
  }
  if (before.employmentType !== after.employmentType) changes.employmentType = after.employmentType;
  if (before.workMode !== after.workMode) changes.workMode = after.workMode;
  if (before.description !== after.description) changes.description = after.description;
  if (!sameList(before.responsibilities, after.responsibilities))
    changes.responsibilities = after.responsibilities;
  if (!sameList(before.qualifications, after.qualifications))
    changes.qualifications = after.qualifications;
  if (!sameTags(before.tags, after.tags)) changes.tags = after.tags;
  const payBefore = [before.salaryMin, before.salaryMax, before.salaryCurrency.toUpperCase(), before.salaryPeriod];
  const payAfter = [after.salaryMin, after.salaryMax, after.salaryCurrency.toUpperCase(), after.salaryPeriod];
  if (payBefore.some((part, index) => part.trim() !== (payAfter[index] ?? "").trim())) {
    changes.salaryMin = after.salaryMin;
    changes.salaryMax = after.salaryMax;
    changes.salaryCurrency = after.salaryCurrency;
    changes.salaryPeriod = after.salaryPeriod;
  }
  return changes;
};

// ---------------------------------------------------------------- list of short items

function ListItemsInput({
  id,
  label,
  placeholder,
  items,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const text = draft.trim();
    if (text === "") return;
    if (text.length < L.listItemMin) {
      setError(`Each item needs at least ${L.listItemMin} characters.`);
      return;
    }
    if (items.length >= L.listItemsMax) {
      setError(`You can add up to ${L.listItemsMax} items.`);
      return;
    }
    setError(null);
    onChange([...items, text]);
    setDraft("");
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>
          {label} <span className="text-xs font-normal text-muted-foreground">(optional)</span>
        </Label>
        <FieldCounter count={items.length} max={L.listItemsMax} unit="items" />
      </div>
      {items.length > 0 && (
        <ol className="space-y-1.5">
          {items.map((item, index) => (
            <li key={`${index}-${item}`} className="flex items-start gap-2 border bg-muted/20 px-3 py-2 text-sm">
              <span className="pt-0.5 text-xs font-bold text-muted-foreground">{index + 1}.</span>
              <span className="min-w-0 flex-1 break-words">{item}</span>
              <button
                type="button"
                aria-label={`Remove "${item}"`}
                onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))}
                className="text-muted-foreground hover:text-destructive"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          maxLength={L.listItemMax}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={add} disabled={draft.trim() === ""}>
          <Plus className="mr-1 h-4 w-4" /> Add
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- form

export default function OpportunityForm({ existing }: { existing?: Opportunity }) {
  const router = useRouter();
  const { data: me } = useMe();
  const createOpportunity = useCreateOpportunity();
  const updateOpportunity = useUpdateOpportunity();
  const isEdit = existing !== undefined;
  const busy = createOpportunity.isPending || updateOpportunity.isPending;

  const [mode, setMode] = useState<"write" | "preview">("write");
  const [formError, setFormError] = useState<string | null>(null);

  // The values as loaded: what an edit is compared against.
  const initialValues = useMemo(() => valuesFrom(existing), [existing]);
  const schema = useMemo(
    () => makeOpportunityFormSchema(existing ? existing.closesAt.slice(0, 10) : null),
    [existing],
  );

  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    formState: { errors },
  } = useForm<OpportunityFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initialValues,
  });
  const values = useWatch({ control }) as OpportunityFormValues;

  // ------------------------------------------------------------ logo
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const logoPreviewUrl = useMemo(() => (logoFile ? URL.createObjectURL(logoFile) : null), [logoFile]);
  useEffect(() => () => {
    if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
  }, [logoPreviewUrl]);
  const shownLogoUrl = logoPreviewUrl ?? (removeLogo ? null : (existing?.companyLogoUrl ?? null));

  const pickLogo = (file: File | undefined) => {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      setLogoError("Please pick a JPG, PNG or WebP picture.");
      return;
    }
    if (file.size > L.logoMaxBytes) {
      setLogoError("The logo can be at most 2 MB.");
      return;
    }
    setLogoError(null);
    setLogoFile(file);
    setRemoveLogo(false);
  };

  const clearLogo = () => {
    setLogoFile(null);
    if (existing?.companyLogoUrl) setRemoveLogo(true);
    if (logoInputRef.current) logoInputRef.current.value = "";
  };

  // ------------------------------------------------------------ submit
  const handleDescriptionChange = useCallback(
    (html: string) => setValue("description", html, { shouldValidate: true }),
    [setValue],
  );
  const handleTagsChange = useCallback(
    (tags: string[]) => setValue("tags", tags, { shouldValidate: true }),
    [setValue],
  );

  const showServerErrors = (error: unknown) => {
    if (isApiError(error)) {
      const known = Object.keys(initialValues);
      for (const [field, messages] of Object.entries(error.fields)) {
        const message = messages?.[0];
        if (message && known.includes(field)) {
          setError(field as keyof OpportunityFormValues, { type: "server", message });
        }
        if (message && field === "logo") setLogoError(message);
      }
    }
    setFormError(getErrorMessage(error, "Something went wrong while saving. Please try again."));
    setMode("write");
  };

  const onSubmit: SubmitHandler<OpportunityFormValues> = async (data) => {
    setFormError(null);
    if (!isEdit) {
      try {
        const created = await createOpportunity.mutateAsync({ fields: toFields(data), logo: logoFile });
        toast.success(
          created.status === "published" ? "Published." : "Sent for review. We'll show it once it's approved.",
        );
        router.push(`/opportunities/${created.id}`);
      } catch (error) {
        showServerErrors(error);
      }
      return;
    }

    const changes = changesBetween(initialValues, data);
    const logoChanged = logoFile !== null || removeLogo;
    if (Object.keys(changes).length === 0 && !logoChanged) {
      toast("Nothing changed.");
      router.push(`/opportunities/${existing.id}`);
      return;
    }
    try {
      const saved = await updateOpportunity.mutateAsync({
        opportunityId: existing.id,
        changes,
        logo: logoFile,
        removeLogo,
      });
      if (saved.status === "pending" && existing.status !== "pending") {
        toast.success("Saved and sent back for review.");
      } else {
        toast.success("Saved.");
      }
      router.push(`/opportunities/${existing.id}`);
    } catch (error) {
      showServerErrors(error);
    }
  };

  const onInvalid = () => setMode("write");

  const publishesDirectly =
    !!me && ["content_creator", "developer_admin", "developer_super_admin"].includes(me.role);
  const isOwnEdit = isEdit && existing.poster?.id === me?.id;

  const descriptionLength = visibleTextLength(values.description ?? "");

  return (
    <div className="space-y-6">
      {!publishesDirectly && !isEdit && (
        <Alert>
          <AlertTitle className="font-bold">Reviewed before it&apos;s public</AlertTitle>
          <AlertDescription>
            A reviewer checks every opportunity from members, usually within a day. You can have up
            to {L.pendingMaxPerMember} waiting at once.
          </AlertDescription>
        </Alert>
      )}
      {!publishesDirectly && isOwnEdit && existing.status === "published" && (
        <Alert>
          <AlertTitle className="font-bold">Changes are reviewed again</AlertTitle>
          <AlertDescription>
            Changing the details hides it until a reviewer approves it again. Changing only the
            closing date keeps it public.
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

        <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-8" noValidate>
          {mode === "preview" && (
            <div className="pt-2">
              <OpportunityView
                preview
                data={{
                  title: values.title ?? "",
                  companyName: values.companyName ?? "",
                  companyWebsite: values.companyWebsite || null,
                  companyLogoUrl: shownLogoUrl,
                  location: values.location ?? "",
                  employmentType: values.employmentType || "FULL_TIME",
                  workMode: values.workMode || "ON_SITE",
                  salary:
                    values.salaryMin && /^[A-Za-z]{3}$/.test(values.salaryCurrency ?? "") && values.salaryPeriod
                      ? {
                          min: Number(values.salaryMin),
                          max: values.salaryMax ? Number(values.salaryMax) : null,
                          currency: (values.salaryCurrency ?? "").toUpperCase(),
                          period: values.salaryPeriod,
                        }
                      : null,
                  description: values.description ?? "",
                  responsibilities: values.responsibilities ?? [],
                  qualifications: values.qualifications ?? [],
                  tags: values.tags ?? [],
                  applyUrl: values.applyUrl || null,
                  applyEmail: values.applyEmail || null,
                  closesAt: `${values.closesAt || utcDateInDays(L.closesInDefaultDays)}T23:59:59.999Z`,
                  publishedAt: existing?.publishedAt ?? null,
                  isClosed: false,
                  poster: existing?.poster ?? (me
                    ? { id: me.id, username: me.username, displayName: me.displayName, avatarUrl: me.avatarUrl }
                    : null),
                }}
              />
            </div>
          )}

          {/* Hidden, not removed, while previewing: the editor keeps its state. */}
          <div className={mode === "preview" ? "hidden" : "space-y-8 pt-2"}>
            {/* ---------------- company */}
            <section className="space-y-6">
              <h2 className="text-lg font-semibold">The company</h2>
              <div className="flex flex-col items-start gap-6 md:flex-row">
                <div className="shrink-0 space-y-2">
                  <Label>
                    Logo <span className="text-xs font-normal text-muted-foreground">(optional)</span>
                  </Label>
                  <div className="flex items-center gap-3">
                    <CompanyLogo url={shownLogoUrl} companyName={values.companyName ?? ""} size="lg" />
                    <div className="flex flex-col gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => logoInputRef.current?.click()}>
                        <ImagePlus className="mr-1.5 h-4 w-4" /> {shownLogoUrl ? "Change" : "Upload"}
                      </Button>
                      {shownLogoUrl && (
                        <Button type="button" variant="ghost" size="sm" onClick={clearLogo} className="text-destructive">
                          <Trash2 className="mr-1.5 h-4 w-4" /> Remove
                        </Button>
                      )}
                    </div>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept={LOGO_TYPES.join(",")}
                      className="hidden"
                      onChange={(event) => pickLogo(event.target.files?.[0])}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">JPG, PNG or WebP, up to 2 MB.</p>
                  {logoError && <p className="text-xs text-destructive">{logoError}</p>}
                </div>

                <div className="w-full flex-1 space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="companyName">Company or farm name</Label>
                      <FieldCounter count={(values.companyName ?? "").length} max={L.companyNameMax} />
                    </div>
                    <Input id="companyName" maxLength={L.companyNameMax} placeholder="e.g. Green Valley Farm" {...register("companyName")} />
                    {errors.companyName && <p className="text-xs text-destructive">{errors.companyName.message}</p>}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="companyWebsite">
                      Website <span className="text-xs font-normal text-muted-foreground">(optional)</span>
                    </Label>
                    <Input id="companyWebsite" type="url" maxLength={L.linkMax} placeholder="https://..." {...register("companyWebsite")} />
                    {errors.companyWebsite && <p className="text-xs text-destructive">{errors.companyWebsite.message}</p>}
                  </div>
                </div>
              </div>
            </section>

            <Separator />

            {/* ---------------- the role */}
            <section className="space-y-6">
              <h2 className="text-lg font-semibold">The opportunity</h2>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="title">Title</Label>
                  <FieldCounter count={(values.title ?? "").length} max={L.titleMax} />
                </div>
                <Input id="title" maxLength={L.titleMax} placeholder="e.g. Farm machinery technician" {...register("title")} />
                {errors.title && <p className="text-xs text-destructive">{errors.title.message}</p>}
              </div>

              <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="employmentType">Type of work</Label>
                  <Controller
                    name="employmentType"
                    control={control}
                    render={({ field }) => (
                      <Select value={field.value || undefined} onValueChange={field.onChange}>
                        <SelectTrigger id="employmentType">
                          <SelectValue placeholder="Choose..." />
                        </SelectTrigger>
                        <SelectContent>
                          {EMPLOYMENT_TYPES.map((type) => (
                            <SelectItem key={type} value={type}>
                              {formatLabel(type)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {errors.employmentType && <p className="text-xs text-destructive">{errors.employmentType.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="workMode">Where</Label>
                  <Controller
                    name="workMode"
                    control={control}
                    render={({ field }) => (
                      <Select value={field.value || undefined} onValueChange={field.onChange}>
                        <SelectTrigger id="workMode">
                          <SelectValue placeholder="Choose..." />
                        </SelectTrigger>
                        <SelectContent>
                          {WORK_MODES.map((workMode) => (
                            <SelectItem key={workMode} value={workMode}>
                              {formatWorkMode(workMode)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {errors.workMode && <p className="text-xs text-destructive">{errors.workMode.message}</p>}
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="location">Location</Label>
                    <FieldCounter count={(values.location ?? "").length} max={L.locationMax} />
                  </div>
                  <Input id="location" maxLength={L.locationMax} placeholder="e.g. Musanze, Rwanda" {...register("location")} />
                  {errors.location && <p className="text-xs text-destructive">{errors.location.message}</p>}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>Description</Label>
                  <FieldCounter count={descriptionLength} max={L.descriptionTextMax} />
                </div>
                <p className="text-xs text-muted-foreground">
                  The role, the place and the people. Pictures can&apos;t be added here (the logo is
                  enough), and links must start with https://.
                </p>
                <Controller
                  name="description"
                  control={control}
                  render={({ field }) => (
                    <RichTextEditor
                      initialContent={field.value}
                      onChange={handleDescriptionChange}
                      maxCharacters={L.descriptionTextMax}
                      showCharacterCount={false}
                      allowPictures={false}
                      pictureRefusedMessage="Pictures can't be added to an opportunity. The company logo is enough."
                      placeholder="Describe the opportunity... (Markdown can be pasted too)"
                    />
                  )}
                />
                {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
              </div>

              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div>
                  <Controller
                    name="responsibilities"
                    control={control}
                    render={({ field }) => (
                      <ListItemsInput
                        id="responsibilities"
                        label="What they'll do"
                        placeholder="e.g. Service the tractors"
                        items={field.value}
                        onChange={field.onChange}
                      />
                    )}
                  />
                  {errors.responsibilities && (
                    <p className="text-xs text-destructive">{fieldErrorMessage(errors.responsibilities)}</p>
                  )}
                </div>
                <div>
                  <Controller
                    name="qualifications"
                    control={control}
                    render={({ field }) => (
                      <ListItemsInput
                        id="qualifications"
                        label="What they'll need"
                        placeholder="e.g. A driving licence"
                        items={field.value}
                        onChange={field.onChange}
                      />
                    )}
                  />
                  {errors.qualifications && (
                    <p className="text-xs text-destructive">{fieldErrorMessage(errors.qualifications)}</p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>
                    Tags <span className="text-xs font-normal text-muted-foreground">(optional)</span>
                  </Label>
                  <FieldCounter count={(values.tags ?? []).length} max={L.tagsMax} unit="tags" />
                </div>
                <Controller
                  name="tags"
                  control={control}
                  render={({ field }) => (
                    <ReactHashTags onChange={handleTagsChange} initialTags={field.value} maxTags={L.tagsMax} />
                  )}
                />
                {errors.tags && <p className="text-xs text-destructive">{fieldErrorMessage(errors.tags)}</p>}
              </div>
            </section>

            <Separator />

            {/* ---------------- pay */}
            <section className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">
                  Pay <span className="text-sm font-normal text-muted-foreground">(optional)</span>
                </h2>
                <p className="text-xs text-muted-foreground">
                  Opportunities that show pay get more interest. Leave all of it empty to not show any.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="space-y-2">
                  <Label htmlFor="salaryMin">From</Label>
                  <Input id="salaryMin" inputMode="numeric" placeholder="300" {...register("salaryMin")} />
                  {errors.salaryMin && <p className="text-xs text-destructive">{errors.salaryMin.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="salaryMax">
                    To <span className="text-xs font-normal text-muted-foreground">(optional)</span>
                  </Label>
                  <Input id="salaryMax" inputMode="numeric" placeholder="500" {...register("salaryMax")} />
                  {errors.salaryMax && <p className="text-xs text-destructive">{errors.salaryMax.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="salaryCurrency">Currency</Label>
                  <Input
                    id="salaryCurrency"
                    maxLength={3}
                    placeholder="USD"
                    className="uppercase"
                    {...register("salaryCurrency")}
                  />
                  {errors.salaryCurrency && <p className="text-xs text-destructive">{errors.salaryCurrency.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="salaryPeriod">Paid</Label>
                  <Controller
                    name="salaryPeriod"
                    control={control}
                    render={({ field }) => (
                      <Select
                        value={field.value || "NONE"}
                        onValueChange={(value) => field.onChange(value === "NONE" ? "" : value)}
                      >
                        <SelectTrigger id="salaryPeriod">
                          <SelectValue placeholder="Choose..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="NONE">Choose...</SelectItem>
                          {SALARY_PERIODS.map((period) => (
                            <SelectItem key={period} value={period}>
                              {PERIOD_LABELS[period]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {errors.salaryPeriod && <p className="text-xs text-destructive">{errors.salaryPeriod.message}</p>}
                </div>
              </div>
            </section>

            <Separator />

            {/* ---------------- how to apply */}
            <section className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">How to apply</h2>
                <p className="text-xs text-muted-foreground">A link, an email address, or both.</p>
              </div>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="applyUrl">Apply link</Label>
                  <Input id="applyUrl" type="url" maxLength={L.linkMax} placeholder="https://..." {...register("applyUrl")} />
                  {errors.applyUrl && <p className="text-xs text-destructive">{errors.applyUrl.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="applyEmail">Apply email</Label>
                  <Input id="applyEmail" type="email" maxLength={L.emailMax} placeholder="jobs@example.com" {...register("applyEmail")} />
                  {errors.applyEmail && <p className="text-xs text-destructive">{errors.applyEmail.message}</p>}
                </div>
              </div>
              <div className="space-y-2 md:max-w-xs">
                <Label htmlFor="closesAt">Closing date</Label>
                <Controller
                  name="closesAt"
                  control={control}
                  render={({ field }) => (
                    <DatePicker
                      id="closesAt"
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      minDate={utcDateInDays(1)}
                      maxDate={utcDateInDays(L.closesInMaxDays)}
                      placeholder="Pick a closing date"
                      aria-invalid={Boolean(errors.closesAt)}
                    />
                  )}
                />
                <p className="text-xs text-muted-foreground">
                  It leaves the list after this day. At most {L.closesInMaxDays} days from today.
                </p>
                {errors.closesAt && <p className="text-xs text-destructive">{errors.closesAt.message}</p>}
              </div>
            </section>
          </div>

          <Separator />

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

          {formError && (
            <Alert variant="destructive">
              <AlertTitle>Couldn&apos;t save</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-3">
            <Button type="submit" size="lg" disabled={busy} className="w-full font-bold">
              {busy ? (
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              ) : isEdit ? (
                <Save className="mr-2 h-5 w-5" />
              ) : (
                <Send className="mr-2 h-5 w-5" />
              )}
              {busy
                ? "Saving..."
                : isEdit
                  ? "Save changes"
                  : publishesDirectly
                    ? "Publish opportunity"
                    : "Send for review"}
            </Button>
            {!isEdit && (
              <p className="text-center text-xs text-muted-foreground">
                {publishesDirectly
                  ? "It is public right away."
                  : "It becomes public once a reviewer approves it."}
              </p>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}
