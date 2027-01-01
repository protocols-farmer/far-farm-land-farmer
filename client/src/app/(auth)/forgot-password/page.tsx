//src/app/(auth)/forgot-password/page.tsx
"use client";

import React, { useState } from "react";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Mail } from "lucide-react";
import Link from "next/link";
import { useForgotPassword } from "@/lib/features/auth/authQueries";
import {
  forgotPasswordSchema,
  type ForgotPasswordFormInput,
  type ForgotPasswordFormValues,
} from "@/lib/features/auth/authSchema";
import { getErrorMessage } from "@/lib/api/client";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { useCountdown, formatCountdown, deadlineIn } from "@/hooks/useCountdown";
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
import GuestOnly from "@/components/layouts/pages/auth/GuestOnly";
import TurnstileWidget, { isTurnstileEnabled } from "@/components/shared/TurnstileWidget";
import { cn } from "@/lib/utils";

function ForgotPasswordContent() {
  const forgotPassword = useForgotPassword();
  // The API answers the same whether or not the email has an account, so nobody can
  // use this page to find out who is registered.
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [sentTo, setSentTo] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const secondsLeft = useCountdown(resendAt);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormInput, unknown, ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const send = async (email: string) => {
    setFormError(null);
    if (isTurnstileEnabled && !turnstileToken) {
      setFormError("Please complete the verification check before requesting a reset link.");
      return;
    }
    try {
      const data = await forgotPassword.mutateAsync({
        email,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      setSentMessage(data.message);
      setSentTo(email);
      setResendAt(deadlineIn(data.nextAllowedInSeconds));
      if (isTurnstileEnabled) {
        setTurnstileToken(null);
        setTurnstileReset((n) => n + 1);
      }
    } catch (error) {
      if (isTurnstileEnabled) {
        setTurnstileToken(null);
        setTurnstileReset((n) => n + 1);
      }
      if (applyApiFieldErrors(error, setError, ["email"])) return;
      setFormError(getErrorMessage(error));
    }
  };

  const onSubmit: SubmitHandler<ForgotPasswordFormValues> = (data) => send(data.email);

  if (sentMessage) {
    return (
      <div className="flex items-center justify-center min-h-[80vh] p-4">
        <Card className="w-full max-w-md border-border text-center">
          <CardHeader>
            <CardTitle>Check your inbox</CardTitle>
            <CardDescription>{sentMessage}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {formError && (
              <Alert variant="destructive" className="text-left">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <p className="text-xs text-muted-foreground">
              The link works once. Didn&apos;t get it? Check your spam folder.
            </p>
            <TurnstileWidget
              action="forgot-password"
              resetSignal={turnstileReset}
              onToken={setTurnstileToken}
              className="pt-1"
            />
          </CardContent>
          <CardFooter className="flex flex-col gap-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={forgotPassword.isPending || secondsLeft > 0}
              onClick={() => send(sentTo)}
            >
              {forgotPassword.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              {secondsLeft > 0
                ? `Send again in ${formatCountdown(secondsLeft)}`
                : "Send the link again"}
            </Button>
            <Link
              href="/login"
              className={cn(buttonVariants({ variant: "outline" }), "w-full")}
            >
              Back to login
            </Link>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center min-h-[80vh] p-4">
      <Card className="w-full max-w-md border-border">
        <CardHeader className="space-y-1">
          <Link
            href="/login"
            className="flex items-center text-xs text-muted-foreground hover:text-primary transition-colors mb-4 w-fit"
          >
            Back to login
          </Link>
          <CardTitle className="text-lg font-semibold">Forgot password?</CardTitle>
          <CardDescription>
            Enter your email and we&apos;ll send you a link to reset your
            password.
          </CardDescription>
        </CardHeader>
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <CardContent className="space-y-4">
            {formError && (
              <Alert variant="destructive" className="animate-in fade-in slide-in-from-top-1">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="email">
                Email address
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  className="pl-10 h-11"
                  {...register("email")}
                />
              </div>
              {errors.email && (
                <p className="text-destructive text-xs font-medium">
                  {errors.email.message}
                </p>
              )}
            </div>

            <TurnstileWidget
              action="forgot-password"
              resetSignal={turnstileReset}
              onToken={setTurnstileToken}
              className="pt-1"
            />
          </CardContent>
          <CardFooter className="mt-6 flex flex-col gap-3">
            <Button
              type="submit"
              className="w-full h-11 font-bold"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                "Send Reset Link"
              )}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <GuestOnly>
      <ForgotPasswordContent />
    </GuestOnly>
  );
}
