//src/components/pages/profile/ProfileForm.tsx
"use client";

import { cn } from "@/lib/utils";
import React, { useState, useRef, useEffect } from "react";
import Image from "next/image";
import { useForm, useWatch, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import type { User } from "@/lib/features/auth/authTypes";
import {
  editProfileSchema,
  countGraphemes,
  USERNAME_MAX_LENGTH,
  DISPLAY_NAME_MAX_GRAPHEMES,
  BIO_MAX_GRAPHEMES,
  TITLE_MAX_GRAPHEMES,
  LOCATION_MAX_GRAPHEMES,
  type EditProfileFormInput,
  type EditProfileFormValues,
} from "@/lib/features/profile/profileSchema";
import {
  useUpdateProfile,
  useUploadProfileImage,
  useRemoveProfileImage,
  ALLOWED_IMAGE_TYPES,
  AVATAR_MAX_BYTES,
  BANNER_MAX_BYTES,
  type ImageKind,
  type UpdateProfileBody,
} from "@/lib/features/profile/profileQueries";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { getErrorMessage } from "@/lib/api/client";
import { dataURLtoFile } from "@/components/shared/dataURLtoFile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardTitle,
  CardDescription,
  CardFooter,
} from "@/components/ui/card";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Camera, Loader2, ImageIcon, Trash2 } from "lucide-react";
import ImageCropper from "@/components/shared/ImageCropper";

interface ProfileFormProps {
  user: User;
  onFinishedEditing: () => void;
}

const getInitials = (name: string | null | undefined): string => {
  if (!name) return "?";
  const words = name.split(" ").filter(Boolean);
  return (
    (words[0]?.charAt(0) ?? "") +
    (words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "")
  ).toUpperCase();
};

const formatMegabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

const IMAGE_LABEL: Record<ImageKind, string> = { avatar: "Avatar", banner: "Banner" };

// Field order matches the form, so the first server error gets focus.
const FIELD_NAMES = [
  "displayName",
  "username",
  "title",
  "location",
  "bio",
  "githubUrl",
  "xUrl",
  "websiteUrl",
] as const;

function CounterField({
  label,
  htmlFor,
  current,
  max,
}: {
  label: string;
  htmlFor: string;
  current: number;
  max: number;
}) {
  return (
    <div className="flex justify-between items-center mb-1">
      <Label htmlFor={htmlFor}>{label}</Label>
      <span
        className={cn(
          "text-xs font-bold",
          current > max ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {current} / {max}
      </span>
    </div>
  );
}

export default function ProfileForm({
  user,
  onFinishedEditing,
}: ProfileFormProps) {
  const updateProfile = useUpdateProfile();
  const uploadImage = useUploadProfileImage();
  const removeImage = useRemoveProfileImage();

  const [uiMessage, setUiMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [croppingImage, setCroppingImage] = useState<{
    src: string;
    kind: ImageKind;
  } | null>(null);
  const [upload, setUpload] = useState<{ kind: ImageKind; progress: number } | null>(
    null,
  );

  const bannerInputRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  // After a text save the form closes by itself, unless the person starts working on a
  // photo first.
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAutoClose = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };
  useEffect(() => cancelAutoClose, []);

  const imageBusy = uploadImage.isPending || removeImage.isPending;

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isDirty },
  } = useForm<EditProfileFormInput, unknown, EditProfileFormValues>({
    resolver: zodResolver(editProfileSchema),
    mode: "onChange",
    defaultValues: {
      displayName: user.displayName,
      username: user.username,
      bio: user.bio ?? "",
      title: user.title ?? "",
      location: user.location ?? "",
      githubUrl: user.githubUrl ?? "",
      xUrl: user.xUrl ?? "",
      websiteUrl: user.websiteUrl ?? "",
    },
  });

  const nameChars = countGraphemes(useWatch({ control, name: "displayName" }) ?? "");
  const userChars = (useWatch({ control, name: "username" }) ?? "").trim().length;
  const bioChars = countGraphemes(useWatch({ control, name: "bio" }) ?? "");
  const titleChars = countGraphemes(useWatch({ control, name: "title" }) ?? "");
  const locChars = countGraphemes(useWatch({ control, name: "location" }) ?? "");

  const handleFileSelect = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: ImageKind,
  ) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;
    cancelAutoClose();

    setUiMessage(null);
    if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setUiMessage({
        type: "error",
        text: "Please choose a JPEG, PNG or WebP image.",
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setCroppingImage({ src: reader.result as string, kind });
    reader.onerror = () =>
      setUiMessage({ type: "error", text: "We couldn't read that image. Please try another one." });
    reader.readAsDataURL(file);
  };

  const handleCropComplete = (croppedImageBase64: string) => {
    if (!croppingImage) return;
    const { kind } = croppingImage;
    setCroppingImage(null);

    // The cropper gives a JPEG data URL.
    const croppedFile = dataURLtoFile(croppedImageBase64, `${kind}.jpg`);
    if (!croppedFile) {
      setUiMessage({ type: "error", text: "We couldn't read that image. Please try another one." });
      return;
    }
    const maxBytes = kind === "avatar" ? AVATAR_MAX_BYTES : BANNER_MAX_BYTES;
    if (croppedFile.size > maxBytes) {
      setUiMessage({
        type: "error",
        text: `That image is too large. The limit is ${formatMegabytes(maxBytes)}.`,
      });
      return;
    }

    setUiMessage(null);
    setUpload({ kind, progress: 0 });
    uploadImage.mutate(
      {
        kind,
        file: croppedFile,
        onProgress: (progress) => setUpload({ kind, progress }),
      },
      {
        onSuccess: () =>
          setUiMessage({ type: "success", text: `${IMAGE_LABEL[kind]} updated.` }),
        onError: (err) =>
          setUiMessage({
            type: "error",
            text: getErrorMessage(err, "We couldn't upload that image. Please try again."),
          }),
        onSettled: () => setUpload(null),
      },
    );
  };

  const handleRemoveImage = (kind: ImageKind) => {
    cancelAutoClose();
    setUiMessage(null);
    removeImage.mutate(kind, {
      onSuccess: () =>
        setUiMessage({ type: "success", text: `${IMAGE_LABEL[kind]} removed.` }),
      onError: (err) =>
        setUiMessage({
          type: "error",
          text: getErrorMessage(err, "We couldn't remove that image. Please try again."),
        }),
    });
  };

  const onTextSubmit: SubmitHandler<EditProfileFormValues> = (data) => {
    setUiMessage(null);

    // Send only what changed. Empty optional fields become null ("remove it").
    const body: UpdateProfileBody = {};
    if (data.displayName !== user.displayName) body.displayName = data.displayName;
    if (data.username !== user.username) body.username = data.username;
    const optional = ["bio", "title", "location", "githubUrl", "xUrl", "websiteUrl"] as const;
    for (const key of optional) {
      const next = data[key] === "" ? null : data[key];
      if (next !== (user[key] ?? null)) body[key] = next;
    }

    if (Object.keys(body).length === 0) {
      setUiMessage({ type: "info", text: "No changes to save." });
      return;
    }

    updateProfile.mutate(body, {
      onSuccess: () => {
        setUiMessage({ type: "success", text: "Profile saved." });
        cancelAutoClose();
        closeTimerRef.current = setTimeout(() => onFinishedEditing(), 1200);
      },
      onError: (err) => {
        if (applyApiFieldErrors(err, setError, FIELD_NAMES)) return;
        setUiMessage({
          type: "error",
          text: getErrorMessage(err, "We couldn't save your profile. Please try again."),
        });
      },
    });
  };

  const isUpdating = updateProfile.isPending;

  return (
    <>
      <Card className="overflow-hidden border-none">
        <form onSubmit={(e) => handleSubmit(onTextSubmit)(e)} noValidate>
          <div className="bg-muted/30 border-b border-dashed pt-6 pb-6 px-6">
            <CardTitle className="text-lg font-semibold text-foreground">
              Edit profile
            </CardTitle>
            <CardDescription className="text-xs font-bold">
              Update your name, bio and photos.
            </CardDescription>
          </div>

          <CardContent className="p-0 relative">
            <div className="relative aspect-[3/1] w-full bg-slate-900 group overflow-hidden border-b">
              {user.bannerUrl ? (
                <Image
                  src={user.bannerUrl}
                  alt="Banner"
                  fill
                  className="object-cover"
                  priority
                />
              ) : (
                <div className="flex items-center justify-center h-full">
                  <ImageIcon className="w-12 h-12 text-white/10" />
                </div>
              )}
              <div className="absolute bottom-4 right-4 z-20 flex gap-2">
                {user.bannerUrl && (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="border border-background"
                    disabled={imageBusy}
                    onClick={() => handleRemoveImage("banner")}
                  >
                    <span className="text-xs font-bold">Remove</span>
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  className="border border-background"
                  disabled={imageBusy}
                  onClick={() => bannerInputRef.current?.click()}
                >
                  <span className="text-xs font-bold">
                    Banner
                  </span>
                </Button>
              </div>
              <input
                type="file"
                ref={bannerInputRef}
                onChange={(e) => handleFileSelect(e, "banner")}
                className="hidden"
                accept={ALLOWED_IMAGE_TYPES.join(",")}
              />
            </div>

            <div className="px-8 relative -mt-16 mb-8 flex flex-wrap items-end gap-4">
              <div className="relative h-32 w-32 shrink-0 group">
                <Avatar className="h-full w-full border-4 border-background ring-2 ring-primary">
                  <AvatarImage
                    src={user.avatarUrl ?? undefined}
                    className="object-cover"
                  />
                  <AvatarFallback className="text-2xl font-bold">
                    {getInitials(user.displayName)}
                  </AvatarFallback>
                </Avatar>
                <Button
                  type="button"
                  size="icon"
                  aria-label="Change avatar"
                  className="absolute bottom-0 right-0 h-10 w-10 border-4 border-background bg-primary hover:bg-primary/90 z-20"
                  disabled={imageBusy}
                  onClick={() => avatarInputRef.current?.click()}
                >
                  <Camera className="h-5 w-5 text-white" />
                </Button>
                <input
                  type="file"
                  ref={avatarInputRef}
                  onChange={(e) => handleFileSelect(e, "avatar")}
                  className="hidden"
                  accept={ALLOWED_IMAGE_TYPES.join(",")}
                />
              </div>
              {user.avatarUrl && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-xs font-bold text-destructive"
                  disabled={imageBusy}
                  onClick={() => handleRemoveImage("avatar")}
                >
                  <Trash2 className="mr-1 h-4 w-4" /> Remove avatar
                </Button>
              )}
              <p className="text-xs text-muted-foreground">
                JPG, PNG, or WebP · Avatar up to 5 MB, Banner up to 8 MB.
              </p>
            </div>
          </CardContent>

          <CardContent className="p-8 space-y-8">
            {upload && (
              <div className="space-y-2 bg-primary/5 p-4 border border-primary/10">
                <div className="flex justify-between text-xs font-bold text-primary">
                  <span>Uploading {IMAGE_LABEL[upload.kind].toLowerCase()}...</span>
                  <span>{upload.progress}%</span>
                </div>
                <Progress value={upload.progress} className="h-1" />
              </div>
            )}

            {uiMessage && (
              <Alert
                variant={uiMessage.type === "error" ? "destructive" : "default"}
                className="border"
              >
                <AlertDescription className="font-bold text-xs">
                  {uiMessage.text}
                </AlertDescription>
              </Alert>
            )}

            {/* Basic info */}
            <div className="grid sm:grid-cols-2 gap-8">
              <div className="space-y-1">
                <CounterField
                  label="Display name"
                  htmlFor="displayName"
                  current={nameChars}
                  max={DISPLAY_NAME_MAX_GRAPHEMES}
                />
                <Input
                  id="displayName"
                  placeholder="Your name"
                  {...register("displayName")}
                  className={cn(" border", errors.displayName && "border-destructive")}
                />
                {errors.displayName && (
                  <p className="text-destructive text-xs font-bold">
                    {errors.displayName.message}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <CounterField
                  label="Username"
                  htmlFor="username"
                  current={userChars}
                  max={USERNAME_MAX_LENGTH}
                />
                <Input
                  id="username"
                  placeholder="e.g. jane_doe"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  {...register("username")}
                  className={cn(" border", errors.username && "border-destructive")}
                />
                {errors.username && (
                  <p className="text-destructive text-xs font-bold">
                    {errors.username.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-8">
              <div className="space-y-1">
                <CounterField
                  label="Professional title"
                  htmlFor="title"
                  current={titleChars}
                  max={TITLE_MAX_GRAPHEMES}
                />
                <Input
                  id="title"
                  placeholder="e.g. Soil scientist"
                  {...register("title")}
                  className={cn("border", errors.title && "border-destructive")}
                />
                {errors.title && (
                  <p className="text-destructive text-xs font-bold">
                    {errors.title.message}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <CounterField
                  label="Location"
                  htmlFor="location"
                  current={locChars}
                  max={LOCATION_MAX_GRAPHEMES}
                />
                <Input
                  id="location"
                  placeholder="e.g. Kigali, Rwanda"
                  {...register("location")}
                  className={cn("border", errors.location && "border-destructive")}
                />
                {errors.location && (
                  <p className="text-destructive text-xs font-bold">
                    {errors.location.message}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <CounterField
                label="Biography"
                htmlFor="bio"
                current={bioChars}
                max={BIO_MAX_GRAPHEMES}
              />
              <Textarea
                id="bio"
                placeholder="A few lines about you..."
                {...register("bio")}
                className={cn(
                  "border min-h-[100px] resize-none",
                  errors.bio && "border-destructive",
                )}
              />
              {errors.bio && (
                <p className="text-destructive text-xs font-bold">
                  {errors.bio.message}
                </p>
              )}
            </div>

            {/* Links */}
            <div className="pt-6 border-t">
              <h3 className="text-xs font-bold mb-6 text-primary">
                External web connections</h3>
              <div className="grid sm:grid-cols-3 gap-6">
                <div className="space-y-1 min-w-0">
                  <Label htmlFor="githubUrl">GitHub URL</Label>
                  <Input
                    id="githubUrl"
                    type="url"
                    inputMode="url"
                    {...register("githubUrl")}
                    className={cn(" border", errors.githubUrl && "border-destructive")}
                    placeholder="https://github.com/your-name"
                  />
                  {errors.githubUrl && (
                    <p className="text-destructive text-xs font-bold leading-tight">
                      {errors.githubUrl.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1 min-w-0">
                  <Label htmlFor="xUrl">X URL</Label>
                  <Input
                    id="xUrl"
                    type="url"
                    inputMode="url"
                    {...register("xUrl")}
                    className={cn(" border", errors.xUrl && "border-destructive")}
                    placeholder="https://x.com/your_name"
                  />
                  {errors.xUrl && (
                    <p className="text-destructive text-xs font-bold leading-tight">
                      {errors.xUrl.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1 min-w-0">
                  <Label htmlFor="websiteUrl">Website URL</Label>
                  <Input
                    id="websiteUrl"
                    type="url"
                    inputMode="url"
                    {...register("websiteUrl")}
                    className={cn(" border", errors.websiteUrl && "border-destructive")}
                    placeholder="https://example.com"
                  />
                  {errors.websiteUrl && (
                    <p className="text-destructive text-xs font-bold leading-tight">
                      {errors.websiteUrl.message}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </CardContent>

          <CardFooter className="bg-muted/30 border-t p-8 flex justify-between items-center">
            <Button
              type="button"
              variant="ghost"
              onClick={onFinishedEditing}
              disabled={isUpdating}
              className="font-bold text-xs"
            >
              Done
            </Button>
            <Button
              type="submit"
              disabled={isUpdating || !isDirty}
              className="min-w-[180px] font-bold text-xs h-12"
            >
              {isUpdating ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Save changes
            </Button>
          </CardFooter>
        </form>
      </Card>

      <Dialog
        open={!!croppingImage}
        onOpenChange={(open) => !open && setCroppingImage(null)}
      >
        <DialogContent className="sm:max-w-lg p-0 overflow-hidden border-none">
          {croppingImage && (
            <ImageCropper
              imageSrc={croppingImage.src}
              aspect={croppingImage.kind === "avatar" ? 1 : 3 / 1}
              onCropDone={handleCropComplete}
              onCancel={() => setCroppingImage(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
