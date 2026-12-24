//src/app/(auth)/reset-password/page.tsx
"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, SubmitHandler, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Lock, Eye, EyeOff } from "lucide-react";
import { useResetPassword } from "@/lib/features/auth/authQueries";
import {
  RESET_TOKEN_PATTERN,
  resetPasswordSchema,
  type ResetPasswordFormInput,
  type ResetPasswordFormValues,
} from "@/lib/features/auth/authSchema";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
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
import PasswordStrengthMeter from "@/components/shared/PasswordStrengthMeter";
import { cn } from "@/lib/utils";

/**
 * The emailed link is /reset-password#token=... The token is in the fragment (#), which
 * browsers never send to any server, so it can't leak into server logs or a Referer.
 * It is read once, then removed from the address bar and history.
 */
const readTokenFromHash = (): string | null => {
  if (typeof window === "undefined") return null;
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (token === null || !RESET_TOKEN_PATTERN.test(token)) return null;
  return token;
};

function InvalidLinkCard() {
  return (
    <Card className="w-full max-w-md border-border">
      <CardHeader className="text-center space-y-2">
        <CardTitle>This link doesn&apos;t work</CardTitle>
        <CardDescription>
          This reset link is invalid, has expired or was already used. Please ask for a
          new one.
        </CardDescription>
      </CardHeader>
      <CardFooter>
        <Link
          href="/forgot-password"
          className={cn(buttonVariants({ variant: "outline" }), "w-full")}
        >
          Ask for a new link
        </Link>
      </CardFooter>
    </Card>
  );
}

function ResetPasswordForm({ token, onInvalidLink }: { token: string; onInvalidLink: () => void }) {
  const router = useRouter();
  const resetPassword = useResetPassword();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormInput, unknown, ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });
  const password = useWatch({ control, name: "password", defaultValue: "" });

  const onSubmit: SubmitHandler<ResetPasswordFormValues> = async (data) => {
    setFormError(null);
    try {
      await resetPassword.mutateAsync({
        token,
        password: data.password,
        confirmPassword: data.confirmPassword,
      });
      router.replace("/login?status=password_reset");
    } catch (err) {
      if (isApiError(err) && err.code === "INVALID_RESET_LINK") {
        onInvalidLink();
        return;
      }
      if (applyApiFieldErrors(err, setError, ["password", "confirmPassword"])) return;
      setFormError(getErrorMessage(err));
    }
  };

  return (
    <Card className="w-full max-w-md border-border">
      <CardHeader className="space-y-1">
        <CardTitle className="text-lg font-semibold">New password</CardTitle>
        <CardDescription>
          Choose a new password. You&apos;ll be logged out on every device and can log in
          again with it.
        </CardDescription>
      </CardHeader>
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <CardContent className="space-y-4">
          {error && (
            <Alert
              variant="destructive"
              className="animate-in fade-in slide-in-from-top-1"
            >
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="password">New password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                className="pl-10 pr-10 h-11"
                placeholder="••••••••"
                {...register("password")}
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
            <PasswordStrengthMeter password={password} />
            {errors.password && (
              <p className="text-destructive text-xs font-medium">
                {errors.password.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="confirmPassword">Confirm new password</Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="confirmPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                className="pl-10 h-11"
                placeholder="••••••••"
                {...register("confirmPassword")}
              />
            </div>
            {errors.confirmPassword && (
              <p className="text-destructive text-xs font-medium">
                {errors.confirmPassword.message}
              </p>
            )}
          </div>
        </CardContent>
        <CardFooter className="mt-4">
          <Button
            type="submit"
            className="w-full h-11 font-bold"
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : (
              "Update Password"
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

export default function ResetPasswordPage() {
  // Read once on the first render. AuthInitializer only renders pages in the browser,
  // after /auth/me answered, so window is available here.
  const [token, setToken] = useState<string | null>(readTokenFromHash);

  // Remove the token from the address bar and history (an external system, not state).
  useEffect(() => {
    if (window.location.hash !== "") {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  return (
    <div className="flex items-center justify-center min-h-[80vh] p-4">
      {token ? (
        <ResetPasswordForm token={token} onInvalidLink={() => setToken(null)} />
      ) : (
        <InvalidLinkCard />
      )}
    </div>
  );
}
