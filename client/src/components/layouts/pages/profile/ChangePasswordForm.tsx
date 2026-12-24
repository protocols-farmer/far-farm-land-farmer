//src/components/pages/profile/ChangePasswordForm.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useForm, useWatch, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useChangePassword } from "@/lib/features/auth/authQueries";
import {
  changePasswordSchema,
  type ChangePasswordFormInput,
  type ChangePasswordFormValues,
} from "@/lib/features/auth/authSchema";
import type { User } from "@/lib/features/auth/authTypes";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { getErrorMessage } from "@/lib/api/client";
import PasswordStrengthMeter from "@/components/shared/PasswordStrengthMeter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const FIELD_NAMES = ["currentPassword", "newPassword", "confirmPassword"] as const;

export default function ChangePasswordForm({ user }: { user: User }) {
  const changePassword = useChangePassword();
  const isLoading = changePassword.isPending;
  // Google/GitHub accounts have no password yet: they set their first one here.
  const hasPassword = user.hasPassword;

  const [uiMessage, setUiMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
    reset,
  } = useForm<ChangePasswordFormInput, unknown, ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  });

  const newPassword = useWatch({ control, name: "newPassword" }) ?? "";

  const onSubmit: SubmitHandler<ChangePasswordFormValues> = (data) => {
    setUiMessage(null);
    if (hasPassword && !data.currentPassword) {
      setError(
        "currentPassword",
        { type: "required", message: "Please enter your current password." },
        { shouldFocus: true },
      );
      return;
    }

    changePassword.mutate(
      {
        currentPassword: hasPassword ? data.currentPassword : undefined,
        newPassword: data.newPassword,
        confirmPassword: data.confirmPassword,
      },
      {
        onSuccess: (result) => {
          const others =
            result.otherSessionsRevoked === 0
              ? ""
              : result.otherSessionsRevoked === 1
                ? " We logged you out on 1 other device."
                : ` We logged you out on ${result.otherSessionsRevoked} other devices.`;
          setUiMessage({
            type: "success",
            text: `${hasPassword ? "Password changed." : "Password set. You can now log in with your email and this password."}${others}`,
          });
          reset();
        },
        onError: (err) => {
          if (applyApiFieldErrors(err, setError, FIELD_NAMES)) return;
          setUiMessage({
            type: "error",
            text: getErrorMessage(err, "We couldn't change your password. Please try again."),
          });
        },
      },
    );
  };

  return (
    <Card className="border-border shadow-sm">
      <CardHeader>
        <CardTitle className="text-xl font-bold">
          {hasPassword ? "Security update" : "Set a password"}
        </CardTitle>
        <CardDescription>
          {hasPassword
            ? "Changing your password logs you out on your other devices."
            : "You log in with Google or GitHub. Add a password to also log in with your email."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!user.emailVerified ? (
          <Alert className="border">
            <AlertDescription className="text-xs font-semibold">
              Please{" "}
              <Link href="/verify-email" className="underline text-primary">
                verify your email
              </Link>{" "}
              before changing your password.
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {uiMessage && (
              <Alert
                variant={uiMessage.type === "error" ? "destructive" : "default"}
                className={cn(
                  "mb-6 animate-in fade-in slide-in-from-left-2",
                  uiMessage.type === "success" &&
                    "bg-primary/5 border-primary/20 text-primary",
                )}
              >
                <AlertDescription className="text-xs font-semibold">
                  {uiMessage.text}
                </AlertDescription>
              </Alert>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
              {/* Hidden username field so password managers save the right account. */}
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={user.email}
                readOnly
                hidden
              />

              {hasPassword && (
                <div className="space-y-1.5">
                  <Label htmlFor="currentPassword">Current password</Label>
                  <div className="relative">
                    <Input
                      placeholder="Your current password"
                      id="currentPassword"
                      type={showCurrent ? "text" : "password"}
                      autoComplete="current-password"
                      className="pr-10 h-10"
                      {...register("currentPassword")}
                      disabled={isLoading}
                    />
                    <button
                      type="button"
                      aria-label={showCurrent ? "Hide password" : "Show password"}
                      onClick={() => setShowCurrent(!showCurrent)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {errors.currentPassword && (
                    <p className="text-destructive text-xs font-medium">
                      {errors.currentPassword.message}
                    </p>
                  )}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-6">
                <div className="space-y-1.5">
                  <Label htmlFor="newPassword">New password</Label>
                  <div className="relative">
                    <Input
                      placeholder="At least 8 characters"
                      id="newPassword"
                      type={showNew ? "text" : "password"}
                      autoComplete="new-password"
                      className="pr-10 h-10"
                      {...register("newPassword")}
                      disabled={isLoading}
                    />
                    <button
                      type="button"
                      aria-label={showNew ? "Hide password" : "Show password"}
                      onClick={() => setShowNew(!showNew)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <PasswordStrengthMeter password={newPassword} />
                  {errors.newPassword && (
                    <p className="text-destructive text-xs font-medium">
                      {errors.newPassword.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="confirmPassword">Confirm new password</Label>
                  <Input
                    placeholder="Type the new password again"
                    id="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    className="h-10"
                    {...register("confirmPassword")}
                    disabled={isLoading}
                  />
                  {errors.confirmPassword && (
                    <p className="text-destructive text-xs font-medium">
                      {errors.confirmPassword.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-2">
                <Button
                  type="submit"
                  disabled={isLoading}
                  className="gap-2 font-bold px-6"
                >
                  {isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : null}
                  {hasPassword ? "Change password" : "Set password"}
                </Button>
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
