//src/components/pages/auth/Register.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useForm, SubmitHandler, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";

import { useRegister } from "@/lib/features/auth/authQueries";
import { useSiteSettings } from "@/lib/features/site/siteQueries";
import {
  registerSchema,
  type RegisterFormInput,
  type RegisterFormValues,
} from "@/lib/features/auth/authSchema";
import { getErrorMessage } from "@/lib/api/client";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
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
import PasswordStrengthMeter from "@/components/shared/PasswordStrengthMeter";
import TurnstileWidget, { isTurnstileEnabled } from "@/components/shared/TurnstileWidget";
import SocialLogin from "./SocialLogin";

const RegisterForm = () => {
  const router = useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const registerAccount = useRegister();
  // Admins can close sign-ups (Admin > Settings). The API refuses them too.
  const { data: site } = useSiteSettings();

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormInput, unknown, RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    mode: "onTouched",
    shouldFocusError: true,
    defaultValues: {
      email: "",
      password: "",
      confirmPassword: "",
      acceptTerms: false,
    },
  });

  const currentPassword = useWatch({ control, name: "password", defaultValue: "" });

  const onSubmit: SubmitHandler<RegisterFormValues> = async (data) => {
    setFormError(null);
    if (isTurnstileEnabled && !turnstileToken) {
      setFormError("Please complete the verification check before creating your account.");
      return;
    }
    try {
      const response = await registerAccount.mutateAsync({
        email: data.email,
        password: data.password,
        confirmPassword: data.confirmPassword,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      if (response.verificationEmailSent) {
        toast.success("Welcome! We've emailed you a 6-digit code to verify your address.", {
          duration: 6000,
        });
      } else {
        toast.error(
          "Your account is ready, but we couldn't send the verification email. You can ask for a new code on the next page.",
          { duration: 8000 },
        );
      }
      router.replace("/verify-email");
    } catch (error) {
      // Turnstile tokens are single-use; refresh the widget so a retry gets a new token.
      if (isTurnstileEnabled) {
        setTurnstileToken(null);
        setTurnstileReset((n) => n + 1);
      }
      const onFields = applyApiFieldErrors(error, setError, [
        "email",
        "password",
        "confirmPassword",
      ]);
      if (!onFields) setFormError(getErrorMessage(error));
    }
  };

  if (site && !site.registrations.open) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background p-4">
        <Card className="w-full max-w-md border-border">
          <CardHeader className="text-center space-y-1">
            <CardTitle className="text-lg font-semibold">
              Sign-ups are closed
            </CardTitle>
            <CardDescription>
              {site.registrations.closedMessage ??
                "New accounts can't be created right now. Please check back later."}
            </CardDescription>
          </CardHeader>
          <CardFooter className="justify-center">
            <p className="text-sm text-muted-foreground">
              Already a member?{" "}
              <Link
                href="/login"
                className="text-primary hover:underline font-medium"
              >
                Log in
              </Link>
            </p>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-background p-4">
      <Card className="w-full max-w-md border-border">
        <CardHeader className="text-center space-y-1">
          <CardTitle className="text-lg font-semibold">
            Create an account
          </CardTitle>
          <CardDescription>
            Already a member?{" "}
            <Link
              href="/login"
              className="text-primary hover:underline font-medium"
            >
              Log in
            </Link>
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <CardContent className="space-y-4">
            {formError && (
              <Alert
                variant="destructive"
                className="animate-in fade-in slide-in-from-top-1"
              >
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="email">Email address</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                {...register("email")}
                className={cn(errors.email && "border-destructive")}
              />
              {errors.email && (
                <p className="text-destructive text-xs font-medium">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  {...register("password")}
                  className={cn(
                    "pr-10",
                    errors.password && "border-destructive",
                  )}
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
              <PasswordStrengthMeter password={currentPassword} />
              {errors.password && (
                <p className="text-destructive text-xs font-medium">
                  {errors.password.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword">Confirm password</Label>
              <Input
                id="confirmPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Type the password again"
                {...register("confirmPassword")}
                className={cn(errors.confirmPassword && "border-destructive")}
              />
              {errors.confirmPassword && (
                <p className="text-destructive text-xs font-medium">
                  {errors.confirmPassword.message}
                </p>
              )}
            </div>

            <Controller
              name="acceptTerms"
              control={control}
              render={({ field }) => (
                <div className="flex items-start space-x-3 pt-2">
                  <Checkbox
                    id="acceptTerms"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    className={cn(
                      "mt-0.5",
                      errors.acceptTerms && "border-destructive",
                    )}
                  />
                  <div className="grid gap-1.5">
                    <Label
                      htmlFor="acceptTerms"
                      className="block cursor-pointer font-normal leading-relaxed"
                    >
                      I agree to the{" "}
                      <Link
                        href="/terms"
                        className="text-primary hover:underline font-medium underline underline-offset-2"
                      >
                        Terms
                      </Link>{" "}
                      and{" "}
                      <Link
                        href="/privacy"
                        className="text-primary hover:underline font-medium underline underline-offset-2"
                      >
                        Privacy Policy
                      </Link>
                    </Label>
                    {errors.acceptTerms && (
                      <p className="text-destructive text-xs font-medium">
                        {errors.acceptTerms.message}
                      </p>
                    )}
                  </div>
                </div>
              )}
            />

            <TurnstileWidget
              action="register"
              resetSignal={turnstileReset}
              onToken={setTurnstileToken}
              className="pt-1"
            />

            <div className="pt-2">
              <SocialLogin label="Or register with" showLegalNotice />
            </div>
          </CardContent>

          <CardFooter className="flex flex-col gap-3">
            <Button
              type="submit"
              disabled={isSubmitting}
              className="w-full mt-5"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="animate-spin mr-2 h-4 w-4" /> Creating
                  account...
                </>
              ) : (
                "Create Account"
              )}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
};

export default RegisterForm;
