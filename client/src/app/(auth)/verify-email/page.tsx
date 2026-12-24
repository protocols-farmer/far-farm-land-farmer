//src/app/(auth)/verify-email/page.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, CheckCircle2, MailCheck } from "lucide-react";
import { useMe, useVerifyEmail } from "@/lib/features/auth/authQueries";
import {
  verifyEmailSchema,
  type VerifyEmailFormInput,
  type VerifyEmailFormValues,
} from "@/lib/features/auth/authSchema";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { useResendVerificationCode } from "@/hooks/useResendVerificationCode";
import { formatCountdown } from "@/hooks/useCountdown";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  CardFooter,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import AuthRequiredCard from "@/components/shared/AuthRequiredCard";
import { cn } from "@/lib/utils";

// Answers about the code itself go under the code field.
const CODE_ERRORS = ["WRONG_CODE", "CODE_EXPIRED", "TOO_MANY_ATTEMPTS"];

function VerifyEmailForm({ email }: { email: string }) {
  const verifyEmail = useVerifyEmail();
  const { resend, isSending, secondsLeft } = useResendVerificationCode();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<VerifyEmailFormInput, unknown, VerifyEmailFormValues>({
    resolver: zodResolver(verifyEmailSchema),
    defaultValues: { code: "" },
  });

  const onSubmit: SubmitHandler<VerifyEmailFormValues> = async (data) => {
    setFormError(null);
    try {
      await verifyEmail.mutateAsync({ code: data.code });
    } catch (error) {
      if (applyApiFieldErrors(error, setError, ["code"])) return;
      if (isApiError(error) && CODE_ERRORS.includes(error.code)) {
        setError("code", { type: "server", message: error.message }, { shouldFocus: true });
        return;
      }
      setFormError(getErrorMessage(error));
    }
  };

  return (
    <Card className="w-full max-w-md mx-auto text-center border-border">
      <CardHeader>
        <div className="mx-auto bg-primary/10 p-3 w-fit mb-2">
          <MailCheck className="h-6 w-6 text-primary" />
        </div>
        <CardTitle className="text-lg font-semibold">Verify your email</CardTitle>
        <CardDescription className="px-2">
          Enter the 6-digit code we sent to{" "}
          <span className="font-medium text-foreground break-all">{email}</span>.
        </CardDescription>
      </CardHeader>

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <CardContent className="space-y-4 text-left">
          {formError && (
            <Alert variant="destructive" className="animate-in fade-in slide-in-from-top-1">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="code">Verification code</Label>
            <Input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              className={cn(
                "h-12 text-center text-2xl font-bold tracking-[0.5em]",
                errors.code && "border-destructive",
              )}
              {...register("code")}
            />
            {errors.code && (
              <p className="text-destructive text-xs font-medium">{errors.code.message}</p>
            )}
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Can&apos;t find it? Check your spam folder, or ask for a new code. Only the
            newest code works.
          </p>
        </CardContent>

        <CardFooter className="mt-6 flex flex-col gap-3">
          <Button type="submit" className="w-full h-11 font-bold" disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Verify email
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={resend}
            disabled={isSending || secondsLeft > 0}
            className="w-full h-11 gap-2 text-xs font-bold"
          >
            {isSending && <Loader2 className="h-3 w-3 animate-spin" />}
            {isSending
              ? "Sending..."
              : secondsLeft > 0
                ? `Send a new code in ${formatCountdown(secondsLeft)}`
                : "Send a new code"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function VerifiedCard() {
  return (
    <Card className="w-full max-w-md mx-auto text-center border-border">
      <CardHeader>
        <div className="mx-auto bg-green-500/10 p-3 w-fit mb-2">
          <CheckCircle2 className="h-6 w-6 text-green-600" />
        </div>
        <CardTitle className="text-lg font-semibold">Email verified</CardTitle>
        <CardDescription className="px-2">
          Your account is fully active. You can now edit your profile and use every feature
          of Far Farm Land.
        </CardDescription>
      </CardHeader>
      <CardFooter className="mt-6">
        <Link href="/profile" className={cn(buttonVariants(), "w-full h-11 font-bold")}>
          Go to your profile
        </Link>
      </CardFooter>
    </Card>
  );
}

export default function VerifyEmailPage() {
  const { data: me } = useMe();

  return (
    <div className="flex items-center justify-center min-h-[80vh] p-4">
      {!me ? (
        <AuthRequiredCard
          title="Verify your email"
          actionText="to verify your email"
          callbackUrl="/verify-email"
        />
      ) : me.emailVerified ? (
        <VerifiedCard />
      ) : (
        <VerifyEmailForm email={me.email} />
      )}
    </div>
  );
}
