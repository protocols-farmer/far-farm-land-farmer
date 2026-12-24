//src/components/pages/profile/DangerZone.tsx
"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import {
  useDeleteAccount,
  useLogout,
  useLogoutAll,
} from "@/lib/features/auth/authQueries";
import {
  deleteAccountSchema,
  type DeleteAccountFormInput,
  type DeleteAccountFormValues,
} from "@/lib/features/auth/authSchema";
import type { User } from "@/lib/features/auth/authTypes";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import SocialLogin from "@/components/layouts/pages/auth/SocialLogin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Loader2 } from "lucide-react";

export default function DangerZone({ user }: { user: User }) {
  const router = useRouter();
  const logout = useLogout();
  const logoutAll = useLogoutAll();
  const deleteAccount = useDeleteAccount();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [needsRecentLogin, setNeedsRecentLogin] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = useForm<DeleteAccountFormInput, unknown, DeleteAccountFormValues>({
    resolver: zodResolver(deleteAccountSchema),
    defaultValues: { password: "" },
  });

  const handleLogout = () => {
    logout.mutate(undefined, {
      onError: () =>
        toast.error("We couldn't reach the server, but you're logged out on this device."),
      onSettled: () => router.replace("/"),
    });
  };

  const handleLogoutAll = () => {
    logoutAll.mutate(undefined, {
      onSuccess: () => {
        toast.success("You've been logged out on all your devices.");
        router.replace("/login");
      },
      onError: (err) =>
        toast.error(getErrorMessage(err, "We couldn't log you out everywhere. Please try again.")),
    });
  };

  const onDialogOpenChange = (open: boolean) => {
    if (deleteAccount.isPending) return;
    setDialogOpen(open);
    if (!open) {
      reset();
      setDeleteError(null);
      setNeedsRecentLogin(false);
    }
  };

  const onDelete: SubmitHandler<DeleteAccountFormValues> = (data) => {
    setDeleteError(null);
    if (user.hasPassword && !data.password) {
      setError("password", { type: "required", message: "Please enter your password." }, { shouldFocus: true });
      return;
    }
    deleteAccount.mutate(
      { password: user.hasPassword ? data.password : undefined },
      {
        onSuccess: (result) => {
          setDialogOpen(false);
          router.replace(
            `/login?status=account_deleted&deleteAfter=${encodeURIComponent(result.deleteAfter)}`,
          );
        },
        onError: (err) => {
          if (isApiError(err) && err.code === "RECENT_LOGIN_REQUIRED") {
            setNeedsRecentLogin(true);
            return;
          }
          if (applyApiFieldErrors(err, setError, ["password"] as const)) return;
          setDeleteError(
            getErrorMessage(err, "We couldn't delete your account. Please try again."),
          );
        },
      },
    );
  };

  return (
    <Card className="bg-card border-border">
      <CardHeader>
        <CardTitle className="text-destructive">Danger zone</CardTitle>
        <CardDescription>
          Proceed with caution. A deleted account can only be kept within 30 days.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-center p-4 border border-dashed">
          <div>
            <h4 className="font-medium">Log out</h4>
            <p className="text-sm text-muted-foreground">
              End your current session on this device.
            </p>
          </div>
          <Button
            onClick={handleLogout}
            variant="outline"
            disabled={logout.isPending}
            className="w-full mt-2 sm:mt-0 sm:w-auto"
          >
            {logout.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Log out
          </Button>
        </div>
        <div className="flex flex-col sm:flex-row justify-between items-center p-4 border border-dashed">
          <div>
            <h4 className="font-medium">Log out everywhere</h4>
            <p className="text-sm text-muted-foreground">
              End every session, on all your devices, including this one.
            </p>
          </div>
          <Button
            onClick={handleLogoutAll}
            variant="outline"
            disabled={logoutAll.isPending}
            className="w-full mt-2 sm:mt-0 sm:w-auto"
          >
            {logoutAll.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Log out everywhere
          </Button>
        </div>
        <div className="flex flex-col sm:flex-row justify-between items-center p-4 border border-dashed border-destructive bg-destructive/5">
          <div>
            <h4 className="font-medium text-destructive">Delete account</h4>
            <p className="text-sm text-muted-foreground">
              Your account is hidden right away and deleted for good after 30 days.
              Log in before then to keep it.
            </p>
          </div>
          <AlertDialog open={dialogOpen} onOpenChange={onDialogOpenChange}>
            <AlertDialogTrigger asChild>
              <Button
                variant="destructive"
                className="w-full mt-2 sm:mt-0 sm:w-auto"
              >
                Delete my account
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <form onSubmit={handleSubmit(onDelete)} noValidate className="space-y-4">
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete your account?</AlertDialogTitle>
                  <AlertDialogDescription asChild>
                    <div className="space-y-2">
                      <p>
                        You&apos;ll be logged out everywhere and your profile will be
                        hidden. Your posts, comments and opportunities stay, shown as
                        &ldquo;Deleted user&rdquo;.
                      </p>
                      <p>
                        After 30 days your account, profile and photos are deleted for
                        good. Changed your mind before then? Just log in and choose
                        &ldquo;Keep my account&rdquo;.
                      </p>
                    </div>
                  </AlertDialogDescription>
                </AlertDialogHeader>

                {needsRecentLogin ? (
                  <div className="space-y-3">
                    <Alert className="border">
                      <AlertDescription className="text-xs font-semibold">
                        For your security, please log in again, then delete your account.
                      </AlertDescription>
                    </Alert>
                    <SocialLogin label="Log in again with" />
                  </div>
                ) : user.hasPassword ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="deletePassword">Type your password to confirm</Label>
                    <input
                      type="text"
                      name="username"
                      autoComplete="username"
                      value={user.email}
                      readOnly
                      hidden
                    />
                    <Input
                      id="deletePassword"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Your password"
                      {...register("password")}
                      disabled={deleteAccount.isPending}
                    />
                    {errors.password && (
                      <p className="text-destructive text-xs font-medium">
                        {errors.password.message}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    You log in with Google or GitHub. If you logged in more than a few
                    minutes ago, we&apos;ll ask you to log in again first.
                  </p>
                )}

                {deleteError && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs font-semibold">
                      {deleteError}
                    </AlertDescription>
                  </Alert>
                )}

                <AlertDialogFooter>
                  <AlertDialogCancel type="button" disabled={deleteAccount.isPending}>
                    Cancel
                  </AlertDialogCancel>
                  {!needsRecentLogin && (
                    <Button
                      type="submit"
                      variant="destructive"
                      disabled={deleteAccount.isPending}
                    >
                      {deleteAccount.isPending && (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      )}
                      Yes, delete my account
                    </Button>
                  )}
                </AlertDialogFooter>
              </form>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}
