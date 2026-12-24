// src/components/layouts/pages/settings/ConnectedAccounts.tsx
"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";
import { FaGithub } from "react-icons/fa";
import {
  useLinkProvider,
  useUnlinkProvider,
} from "@/lib/features/auth/authQueries";
import {
  linkProviderSchema,
  type LinkProviderFormInput,
  type LinkProviderFormValues,
} from "@/lib/features/auth/authSchema";
import type { OAuthProvider, User } from "@/lib/features/auth/authTypes";
import { applyApiFieldErrors } from "@/lib/api/formErrors";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import SocialLogin from "@/components/layouts/pages/auth/SocialLogin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const GoogleIcon = () => (
  <svg role="img" viewBox="0 0 24 24" className="h-5 w-5">
    <path
      fill="currentColor"
      d="M12.48 10.92v3.28h7.84c-.24 1.84-.85 3.18-1.73 4.1-1.02 1.02-2.3 1.62-3.85 1.62-4.64 0-8.54-3.82-8.54-8.42s3.9-8.42 8.54-8.42c2.48 0 4.38.92 5.98 2.42l2.26-2.26C18.83 2.15 16.05 1 12.48 1 5.88 1 1 6.64 1 12.55s4.88 11.55 11.48 11.55c3.45 0 6.04-1.18 7.96-3.1 2.1-2.1 2.56-5.2 2.56-7.84 0-.5-.04-.9-.12-1.32H12.48z"
    ></path>
  </svg>
);

const PROVIDERS: { id: OAuthProvider; name: string; icon: React.ReactNode }[] = [
  { id: "google", name: "Google", icon: <GoogleIcon /> },
  { id: "github", name: "GitHub", icon: <FaGithub className="h-5 w-5" /> },
];

const LINK_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Connecting was cancelled. Nothing changed.",
  in_use: "That account is already connected to another Far Farm Land account.",
  provider_already_linked:
    "Another account from this provider is already connected. Disconnect it first.",
  state_invalid: "That link expired. Please try connecting again.",
};

export default function ConnectedAccounts({ user }: { user: User }) {
  const unlinkProvider = useUnlinkProvider();
  // Which provider the "confirm it's you" dialog is open for.
  const [connecting, setConnecting] = useState<OAuthProvider | null>(null);

  // Removing the only way to log in would lock the account; the API refuses it too.
  const isLastLoginMethod = !user.hasPassword && user.linkedProviders.length <= 1;

  const onDisconnect = (provider: OAuthProvider, name: string) => {
    unlinkProvider.mutate(provider, {
      onSuccess: () => toast.success(`${name} was disconnected.`),
      onError: (err) =>
        toast.error(getErrorMessage(err, "We couldn't disconnect this account. Please try again.")),
    });
  };

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">Connected accounts</CardTitle>
        <CardDescription>
          {user.hasPassword
            ? "Log in with Google or GitHub as well as your password."
            : "Choose which accounts you can log in with."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 border p-3">
        {PROVIDERS.map((provider) => {
          const connected = user.linkedProviders.includes(provider.id);
          const pendingThis =
            unlinkProvider.isPending && unlinkProvider.variables === provider.id;
          return (
            <div
              key={provider.id}
              data-testid={`provider-${provider.id}`}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border p-4 shadow-sm bg-background/50"
            >
              <div className="flex items-center gap-3">
                {provider.icon}
                <div className="space-y-0.5">
                  <p className="font-medium">{provider.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {connected
                      ? isLastLoginMethod
                        ? "Connected. Your only way to log in, so it can't be removed."
                        : "Connected"
                      : "Not connected"}
                  </p>
                </div>
              </div>
              {connected ? (
                <Button
                  variant="outline"
                  className="w-full sm:w-auto"
                  disabled={isLastLoginMethod || unlinkProvider.isPending}
                  onClick={() => onDisconnect(provider.id, provider.name)}
                >
                  {pendingThis && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Disconnect
                </Button>
              ) : user.emailVerified ? (
                <Button
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => setConnecting(provider.id)}
                >
                  Connect
                </Button>
              ) : (
                <Link href="/verify-email" className="text-sm underline text-primary">
                  Verify email to connect
                </Link>
              )}
            </div>
          );
        })}
      </CardContent>
      {connecting !== null && (
        <ConnectDialog
          key={connecting}
          user={user}
          provider={connecting}
          onClose={() => setConnecting(null)}
        />
      )}
    </Card>
  );
}

// Connecting gives a lasting way into the account, so it is confirmed first, like
// changing the email: the password, or a recent login for accounts without one.
function ConnectDialog({
  user,
  provider,
  onClose,
}: {
  user: User;
  provider: OAuthProvider;
  onClose: () => void;
}) {
  const linkProvider = useLinkProvider();
  const [formError, setFormError] = useState<string | null>(null);
  const [needsRecentLogin, setNeedsRecentLogin] = useState(false);
  const providerName = PROVIDERS.find((item) => item.id === provider)?.name ?? provider;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<LinkProviderFormInput, unknown, LinkProviderFormValues>({
    resolver: zodResolver(linkProviderSchema),
    defaultValues: { password: "" },
  });

  // While the browser is on its way to the provider, the button stays busy.
  const busy = linkProvider.isPending || linkProvider.isSuccess;

  const onOpenChange = (open: boolean) => {
    if (!open && !busy) onClose();
  };

  const onSubmit: SubmitHandler<LinkProviderFormValues> = (data) => {
    setFormError(null);
    if (user.hasPassword && !data.password) {
      setError("password", { type: "required", message: "Please enter your password." }, { shouldFocus: true });
      return;
    }
    linkProvider.mutate(
      { provider, password: user.hasPassword ? data.password : undefined },
      {
        onError: (err) => {
          if (isApiError(err) && err.code === "RECENT_LOGIN_REQUIRED") {
            setNeedsRecentLogin(true);
            return;
          }
          if (applyApiFieldErrors(err, setError, ["password"] as const)) return;
          setFormError(
            getErrorMessage(err, "We couldn't start connecting your account. Please try again."),
          );
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Connect {providerName}</DialogTitle>
            <DialogDescription>
              You&apos;ll be able to log in with {providerName}. First, confirm it&apos;s you.
            </DialogDescription>
          </DialogHeader>

          {needsRecentLogin ? (
            <div className="space-y-3">
              <Alert className="border">
                <AlertDescription className="text-xs font-semibold">
                  For your security, please log in again, then connect the account.
                </AlertDescription>
              </Alert>
              <SocialLogin label="Log in again with" />
            </div>
          ) : user.hasPassword ? (
            <div className="space-y-1.5">
              <Label htmlFor="linkPassword">Your password</Label>
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={user.email}
                readOnly
                hidden
              />
              <Input
                id="linkPassword"
                type="password"
                autoComplete="current-password"
                placeholder="Your password"
                {...register("password")}
                disabled={busy}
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

          {formError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs font-semibold">{formError}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            {!needsRecentLogin && (
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Continue to {providerName}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The API sends the browser back to /settings?linked=<provider> or ?linkError=<code>
 * after connecting. Shows the answer once, then removes it from the address bar so a
 * reload doesn't show it again. Needs a <Suspense> parent (useSearchParams).
 */
export function LinkResultNotice() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const shown = useRef(false);

  const linked = searchParams.get("linked");
  const linkError = searchParams.get("linkError");

  useEffect(() => {
    if (shown.current) return;
    if (linked === null && linkError === null) return;
    shown.current = true;
    if (linked !== null) {
      const provider = PROVIDERS.find((item) => item.id === linked);
      toast.success(`${provider?.name ?? "Your account"} is now connected.`);
    } else if (linkError !== null) {
      toast.error(
        LINK_ERROR_MESSAGES[linkError] ?? "We couldn't connect your account. Please try again.",
      );
    }
    router.replace("/settings", { scroll: false });
  }, [linked, linkError, router]);

  return null;
}
