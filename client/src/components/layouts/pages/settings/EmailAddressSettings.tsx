// src/components/layouts/pages/settings/EmailAddressSettings.tsx
"use client";

import React, { useState } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";
import {
  useCancelEmailChange,
  useConfirmEmailChange,
  useRequestEmailChange,
} from "@/lib/features/auth/authQueries";
import {
  changeEmailSchema,
  confirmEmailChangeSchema,
  type ChangeEmailFormInput,
  type ChangeEmailFormValues,
  type ConfirmEmailChangeFormInput,
  type ConfirmEmailChangeFormValues,
} from "@/lib/features/auth/authSchema";
import type { User } from "@/lib/features/auth/authTypes";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import SocialLogin from "@/components/layouts/pages/auth/SocialLogin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function EmailAddressSettings({ user }: { user: User }) {
  const [editing, setEditing] = useState(false);

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">Email address</CardTitle>
        <CardDescription>
          Where we send codes, password resets and account notices.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 border p-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border p-4 shadow-sm bg-background/50">
          <div className="space-y-0.5 min-w-0">
            <p className="font-medium break-all" data-testid="current-email">
              {user.email}
            </p>
            <p className="text-sm text-muted-foreground">
              {user.emailVerified ? "Verified" : "Not verified yet"}
            </p>
          </div>
          {!user.pendingEmail && !editing && (
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => setEditing(true)}
            >
              Change email
            </Button>
          )}
        </div>

        {user.pendingEmail ? (
          <ConfirmStep pendingEmail={user.pendingEmail} onRestart={() => setEditing(true)} />
        ) : (
          editing && <RequestStep user={user} onClose={() => setEditing(false)} />
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- step 1

function RequestStep({ user, onClose }: { user: User; onClose: () => void }) {
  const requestChange = useRequestEmailChange();
  const [formError, setFormError] = useState<string | null>(null);
  const [needsRecentLogin, setNeedsRecentLogin] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ChangeEmailFormInput, unknown, ChangeEmailFormValues>({
    resolver: zodResolver(changeEmailSchema),
    defaultValues: { newEmail: "", password: "" },
  });

  const onSubmit: SubmitHandler<ChangeEmailFormValues> = (data) => {
    setFormError(null);
    if (user.hasPassword && !data.password) {
      setError("password", { type: "required", message: "Please enter your password." }, { shouldFocus: true });
      return;
    }
    requestChange.mutate(
      {
        newEmail: data.newEmail,
        password: user.hasPassword ? data.password : undefined,
      },
      {
        onSuccess: (result) => {
          toast.success(`We sent a code to ${result.pendingEmail}.`);
          onClose();
        },
        onError: (err) => {
          if (isApiError(err) && err.code === "RECENT_LOGIN_REQUIRED") {
            setNeedsRecentLogin(true);
            return;
          }
          if (applyApiFieldErrors(err, setError, ["newEmail", "password"] as const)) return;
          setFormError(getErrorMessage(err, "We couldn't start the email change. Please try again."));
        },
      },
    );
  };

  if (needsRecentLogin) {
    return (
      <div className="space-y-3 border p-4 bg-background/50">
        <Alert className="border">
          <AlertDescription className="text-xs font-semibold">
            For your security, please log in again, then change your email.
          </AlertDescription>
        </Alert>
        <SocialLogin label="Log in again with" />
        <Button variant="ghost" className="w-full" onClick={onClose}>
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-4 border p-4 bg-background/50"
    >
      <div className="space-y-1.5">
        <Label htmlFor="newEmail">New email</Label>
        <Input
          id="newEmail"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          {...register("newEmail")}
          disabled={requestChange.isPending}
        />
        {errors.newEmail && (
          <p className="text-destructive text-xs font-medium">{errors.newEmail.message}</p>
        )}
      </div>

      {user.hasPassword ? (
        <div className="space-y-1.5">
          <Label htmlFor="changeEmailPassword">Your password</Label>
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={user.email}
            readOnly
            hidden
          />
          <Input
            id="changeEmailPassword"
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            {...register("password")}
            disabled={requestChange.isPending}
          />
          {errors.password && (
            <p className="text-destructive text-xs font-medium">{errors.password.message}</p>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          You log in with Google or GitHub. If you logged in more than a few minutes ago,
          we&apos;ll ask you to log in again first.
        </p>
      )}

      <p className="text-sm text-muted-foreground">
        We&apos;ll send a 6-digit code to the new address. Your email only changes once
        you enter it.
      </p>

      {formError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs font-semibold">{formError}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col sm:flex-row gap-2 sm:justify-end">
        <Button type="button" variant="ghost" onClick={onClose} disabled={requestChange.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={requestChange.isPending}>
          {requestChange.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Send code
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- step 2

function ConfirmStep({
  pendingEmail,
  onRestart,
}: {
  pendingEmail: string;
  onRestart: () => void;
}) {
  const confirmChange = useConfirmEmailChange();
  const cancelChange = useCancelEmailChange();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ConfirmEmailChangeFormInput, unknown, ConfirmEmailChangeFormValues>({
    resolver: zodResolver(confirmEmailChangeSchema),
    defaultValues: { code: "" },
  });

  const onSubmit: SubmitHandler<ConfirmEmailChangeFormValues> = (data) => {
    setFormError(null);
    confirmChange.mutate(
      { code: data.code },
      {
        onSuccess: () => toast.success("Your email was changed."),
        onError: (err) => {
          if (applyApiFieldErrors(err, setError, ["code"] as const)) return;
          // A burned or expired code ends the request: the form goes back to step 1,
          // so this answer is shown as a toast instead.
          if (isApiError(err) && (err.code === "CODE_EXPIRED" || err.code === "TOO_MANY_ATTEMPTS" || err.code === "EMAIL_TAKEN")) {
            toast.error(err.message);
            return;
          }
          if (isApiError(err) && err.code === "WRONG_CODE") {
            setError("code", { type: "server", message: err.message }, { shouldFocus: true });
            return;
          }
          setFormError(getErrorMessage(err, "We couldn't check your code. Please try again."));
        },
      },
    );
  };

  const onCancel = (restart: boolean) => {
    cancelChange.mutate(undefined, {
      onSuccess: () => {
        if (restart) onRestart();
      },
      onError: (err) =>
        toast.error(getErrorMessage(err, "We couldn't cancel the email change. Please try again.")),
    });
  };

  const busy = confirmChange.isPending || cancelChange.isPending;

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-4 border p-4 bg-background/50"
    >
      <p className="text-sm">
        Enter the 6-digit code we sent to{" "}
        <span className="font-medium break-all" data-testid="pending-email">
          {pendingEmail}
        </span>
        .
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="emailChangeCode">Code</Label>
        <Input
          id="emailChangeCode"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="123456"
          className={cn(
            "h-12 text-center text-2xl font-bold tracking-[0.5em]",
            errors.code && "border-destructive",
          )}
          {...register("code")}
          disabled={busy}
        />
        {errors.code && (
          <p className="text-destructive text-xs font-medium">{errors.code.message}</p>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Can&apos;t find it? Check your spam folder, or start over to get a new code.
      </p>

      {formError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs font-semibold">{formError}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col sm:flex-row gap-2 sm:justify-end">
        <Button type="button" variant="ghost" onClick={() => onCancel(false)} disabled={busy}>
          Cancel change
        </Button>
        <Button type="button" variant="outline" onClick={() => onCancel(true)} disabled={busy}>
          Start over
        </Button>
        <Button type="submit" disabled={busy}>
          {confirmChange.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Confirm
        </Button>
      </div>
    </form>
  );
}
