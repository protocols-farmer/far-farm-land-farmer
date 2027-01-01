//src/components/pages/auth/Login.tsx
"use client";

import React, { useEffect, useState, useMemo, Suspense } from "react";
import Link from "next/link";
import { Eye, EyeOff, Loader2, AlertCircle, CheckCircle, Info, Ban } from "lucide-react";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter, useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { useLogin } from "@/lib/features/auth/authQueries";
import {
  loginSchema,
  type LoginFormInput,
  type LoginFormValues,
} from "@/lib/features/auth/authSchema";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { safeCallbackUrl } from "@/lib/utils/safeRedirect";
import { saveAppealToken } from "@/lib/features/appeals/appealQueries";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import SocialLogin from "./SocialLogin";
import KeepAccount, { formatDeleteDate } from "./KeepAccount";

type Message = {
  type: "success" | "info" | "error";
  text: string;
  icon: typeof Info;
};

// ?oauthError=... set by the API when Google/GitHub login fails.
const OAUTH_ERRORS: Record<string, string> = {
  access_denied: "You cancelled the login. No problem, you can try again.",
  account_banned: "This account has been suspended.",
  email_not_verified:
    "Your Google/GitHub email isn't verified there. Please verify it with them first, or register with email and password.",
  invalid_request: "That login link didn't work. Please try again.",
  provider_error: "We couldn't log you in with that provider. Please try again.",
  provider_unavailable: "That login option isn't available right now.",
  provider_disconnected:
    "You disconnected this account from Far Farm Land. Log in another way, then connect it again in Settings if you want it back.",
  rate_limited: "Too many attempts. Please wait a moment and try again.",
  registrations_closed:
    "There's no Far Farm Land account with that Google/GitHub email, and sign-ups are closed right now. Please check back later.",
  state_invalid: "That login took too long or was opened in another browser. Please try again.",
  temporarily_unavailable: "Login is temporarily unavailable. Please try again in a minute.",
};

// ?status=... set by our own pages.
const STATUS_MESSAGES: Record<string, Message> = {
  account_deleted: {
    type: "success",
    text: "Your account is scheduled to be deleted and you've been logged out. Changed your mind? Log in before then to keep it.",
    icon: CheckCircle,
  },
  session_expired: {
    type: "info",
    text: "Your session has ended. Please log in again to continue.",
    icon: Info,
  },
  banned: {
    type: "error",
    text: "This account has been suspended.",
    icon: Ban,
  },
  password_reset: {
    type: "success",
    text: "Your password has been changed. Please log in with your new password.",
    icon: CheckCircle,
  },
};

const banMessage = (bannedUntil: unknown, reason: unknown): string => {
  let text = "This account has been suspended";
  if (typeof bannedUntil === "string") {
    text += ` until ${format(new Date(bannedUntil), "d MMMM yyyy, HH:mm")}`;
  }
  text += ".";
  if (typeof reason === "string" && reason !== "") text += ` Reason: ${reason}`;
  return text;
};

const LoginFormContent = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = safeCallbackUrl(searchParams.get("callbackUrl"));

  const [showPassword, setShowPassword] = useState(false);
  const [submissionError, setSubmissionError] = useState<Message | null>(null);
  // A suspended or banned password login came with an appeal code (kept in this tab).
  const [canAppeal, setCanAppeal] = useState(false);
  // Correct login on an account scheduled for deletion: offer to keep it.
  const [pendingDeletion, setPendingDeletion] = useState<{
    restoreToken: string;
    deleteAfter: string;
  } | null>(null);
  const login = useLogin();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormInput, unknown, LoginFormValues>({
    resolver: zodResolver(loginSchema),
    mode: "onTouched",
    shouldFocusError: true,
    defaultValues: { identifier: "", password: "" },
  });

  const urlMessage = useMemo((): Message | null => {
    const oauthError = searchParams.get("oauthError");
    if (oauthError) {
      return {
        type: "error",
        text: OAUTH_ERRORS[oauthError] ?? "We couldn't log you in. Please try again.",
        icon: AlertCircle,
      };
    }
    const status = searchParams.get("status");
    if (status === "account_deleted") {
      // The date comes from the delete response (Settings), when there is one.
      const deleteDate = formatDeleteDate(searchParams.get("deleteAfter") ?? "");
      if (deleteDate) {
        return {
          type: "success",
          text: `Your account will be deleted on ${deleteDate} and you've been logged out. Changed your mind? Log in before then to keep it.`,
          icon: CheckCircle,
        };
      }
    }
    if (status === "deletion_still_scheduled") {
      // "Not now" on the keep-your-account page (Google/GitHub login).
      const deleteDate = formatDeleteDate(searchParams.get("deleteAfter") ?? "");
      return {
        type: "info",
        text: deleteDate
          ? `Nothing changed: your account will still be deleted on ${deleteDate}. Log in again before then if you change your mind.`
          : "Nothing changed: your account is still scheduled to be deleted.",
        icon: Info,
      };
    }
    if (status && STATUS_MESSAGES[status]) return STATUS_MESSAGES[status];
    return null;
  }, [searchParams]);

  const activeMessage = submissionError ?? urlMessage;

  // Google/GitHub login of a suspended or banned account: the API puts the appeal code
  // in the URL fragment (never sent to a server). Keep it for /appeals and clear the URL.
  const oauthBanned = searchParams.get("oauthError") === "account_banned";
  useEffect(() => {
    if (!oauthBanned) return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("appealToken");
    if (!token) return;
    saveAppealToken(token);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, [oauthBanned]);
  const showAppealLink = canAppeal || (oauthBanned && submissionError === null);

  const onSubmit: SubmitHandler<LoginFormValues> = async (data) => {
    setSubmissionError(null);
    try {
      await login.mutateAsync({ identifier: data.identifier, password: data.password });
      router.replace(callbackUrl);
    } catch (error) {
      if (applyApiFieldErrors(error, setError, ["identifier", "password"])) return;
      if (
        isApiError(error) &&
        error.code === "ACCOUNT_PENDING_DELETION" &&
        typeof error.body.restoreToken === "string" &&
        typeof error.body.deleteAfter === "string"
      ) {
        setPendingDeletion({
          restoreToken: error.body.restoreToken,
          deleteAfter: error.body.deleteAfter,
        });
        return;
      }
      if (isApiError(error) && error.code === "ACCOUNT_BANNED") {
        if (typeof error.body.appealToken === "string") {
          saveAppealToken(error.body.appealToken);
          setCanAppeal(true);
        }
        setSubmissionError({
          type: "error",
          text: banMessage(error.body.bannedUntil, error.body.reason),
          icon: Ban,
        });
        return;
      }
      setSubmissionError({ type: "error", text: getErrorMessage(error), icon: AlertCircle });
    }
  };

  if (pendingDeletion) {
    return (
      <KeepAccount
        restoreToken={pendingDeletion.restoreToken}
        deleteAfter={pendingDeletion.deleteAfter}
        redirectTo={callbackUrl}
        onDecline={() => {
          const deleteDate = formatDeleteDate(pendingDeletion.deleteAfter);
          setPendingDeletion(null);
          setSubmissionError({
            type: "info",
            text: deleteDate
              ? `Nothing changed: your account will still be deleted on ${deleteDate}. Log in again before then if you change your mind.`
              : "Nothing changed: your account is still scheduled to be deleted.",
            icon: Info,
          });
        }}
      />
    );
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-background p-4">
      <Card className="w-full max-w-md border-border">
        <CardHeader className="text-center space-y-1">
          <CardTitle className="text-lg font-semibold">
            Welcome back
          </CardTitle>
          <CardDescription>
            Don&apos;t have an account?{" "}
            <Link
              href="/register"
              className="text-primary hover:underline font-medium"
            >
              Register
            </Link>
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <CardContent className="space-y-4">
            {activeMessage && (
              <Alert
                variant={
                  activeMessage.type === "error" ? "destructive" : "default"
                }
                className={cn(
                  "animate-in fade-in slide-in-from-top-1",
                  activeMessage.type === "info" &&
                    "bg-blue-500/10 border-blue-500/30 text-blue-700 dark:text-blue-300",
                  activeMessage.type === "success" &&
                    "bg-green-500/10 border-green-500/30 text-green-700 dark:text-green-300",
                )}
              >
                <AlertDescription>
                  {activeMessage.text}
                  {showAppealLink && (
                    <Link href="/appeals" className="mt-2 block font-semibold underline">
                      Appeal this decision
                    </Link>
                  )}
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="identifier">Email or username</Label>
              <Input
                id="identifier"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="you@example.com"
                {...register("identifier")}
              />
              {errors.identifier && (
                <p className="text-destructive text-xs font-medium">
                  {errors.identifier.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <Label htmlFor="password">Password</Label>
                <Link
                  href="/forgot-password"
                  className={cn(
                    buttonVariants({ variant: "link", size: "sm" }),
                    "h-auto p-0 text-xs",
                  )}
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  {...register("password")}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {errors.password && (
                <p className="text-destructive text-xs font-medium">
                  {errors.password.message}
                </p>
              )}
            </div>

            <div>
              <SocialLogin showLegalNotice />
            </div>
          </CardContent>

          <CardFooter>
            <Button
              type="submit"
              disabled={isSubmitting}
              className="w-full mt-5"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="animate-spin mr-2 h-4 w-4" /> Logging
                  in...
                </>
              ) : (
                "Log In"
              )}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
};

const LoginForm = () => (
  <Suspense
    fallback={
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="animate-spin h-8 w-8 text-primary" />
      </div>
    }
  >
    <LoginFormContent />
  </Suspense>
);

export default LoginForm;
