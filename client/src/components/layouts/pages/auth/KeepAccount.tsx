// src/components/layouts/pages/auth/KeepAccount.tsx
"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { AlertCircle, CalendarClock, Loader2 } from "lucide-react";
import { useRestoreAccount } from "@/lib/features/auth/authQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { saveAppealToken } from "@/lib/features/appeals/appealQueries";
import { Button, buttonVariants } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** "January 16, 2027", or null for a date we can't read. */
export const formatDeleteDate = (deleteAfter: string): string | null => {
  const date = new Date(deleteAfter);
  if (Number.isNaN(date.getTime())) return null;
  return format(date, "MMMM d, yyyy");
};

type KeepAccountProps = {
  restoreToken: string;
  deleteAfter: string;
  /** Where to go once the account is kept. */
  redirectTo: string;
  /** "Not now": the account stays scheduled for deletion. */
  onDecline: () => void;
};

/**
 * Shown after a correct login (password, Google or GitHub) on an account that is
 * scheduled for deletion. Nothing is logged in until the owner chooses to keep it.
 */
export default function KeepAccount({
  restoreToken,
  deleteAfter,
  redirectTo,
  onDecline,
}: KeepAccountProps) {
  const router = useRouter();
  const restore = useRestoreAccount();
  const [error, setError] = useState<string | null>(null);
  const [canAppeal, setCanAppeal] = useState(false);
  const [expired, setExpired] = useState(false);
  const deleteDate = formatDeleteDate(deleteAfter);

  const onKeep = () => {
    setError(null);
    restore.mutate(
      { restoreToken },
      {
        onSuccess: () => {
          toast.success("Welcome back! Your account won't be deleted.");
          router.replace(redirectTo);
        },
        onError: (err) => {
          if (isApiError(err) && err.code === "RESTORE_TOKEN_INVALID") {
            setExpired(true);
            return;
          }
          // Suspended or banned meanwhile: offer the appeal with the code that came along.
          if (isApiError(err) && err.code === "ACCOUNT_BANNED" && typeof err.body.appealToken === "string") {
            saveAppealToken(err.body.appealToken);
            setCanAppeal(true);
          }
          setError(getErrorMessage(err, "We couldn't keep your account. Please try again."));
        },
      },
    );
  };

  return (
    <div className="flex items-center justify-center min-h-screen bg-background p-4">
      <Card className="w-full max-w-md border-border">
        <CardHeader className="space-y-3">
          <div className="flex h-10 w-10 items-center justify-center border border-border bg-muted">
            <CalendarClock className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <CardTitle className="text-lg font-semibold">
            Your account is scheduled to be deleted
          </CardTitle>
          <CardDescription className="space-y-2">
            <span className="block">
              {deleteDate
                ? `It will be deleted for good on ${deleteDate}.`
                : "It will be deleted for good soon."}{" "}
              Until then your profile is hidden, and your posts and comments show
              &ldquo;Deleted user&rdquo;.
            </span>
            <span className="block">
              Keep it to log in and have everything back as it was.
            </span>
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-3">
          {expired && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                This took too long. Please log in again to keep your account.
              </AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                {error}
                {canAppeal && (
                  <Link href="/appeals" className="mt-2 block font-semibold underline">
                    Appeal this decision
                  </Link>
                )}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>

        <CardFooter className="flex flex-col gap-2 sm:flex-row-reverse">
          {expired ? (
            <Link href="/login" className={cn(buttonVariants(), "w-full sm:flex-1")}>
              Log in again
            </Link>
          ) : (
            <Button onClick={onKeep} disabled={restore.isPending} className="w-full sm:flex-1">
              {restore.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Keep my account
            </Button>
          )}
          <Button
            variant="outline"
            onClick={onDecline}
            disabled={restore.isPending}
            className="w-full sm:flex-1"
          >
            Not now
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
