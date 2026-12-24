// src/components/shared/AuthRequiredCard.tsx
"use client";

import React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface AuthRequiredCardProps {
  title?: string;
  description?: string;
  actionText?: string;
  /** Where to come back to after logging in (a path on this site). */
  callbackUrl?: string;
}

export default function AuthRequiredCard({
  title = "Please log in",
  description,
  actionText = "to continue your journey",
  callbackUrl,
}: AuthRequiredCardProps) {
  const loginHref = callbackUrl
    ? `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`
    : "/login";
  return (
    <div className="flex items-center justify-center p-6">
      <Card className="w-full max-w-md border-primary/20 bg-card/50 backdrop-blur">
        <CardHeader className="text-center">
          <CardTitle className="text-lg font-semibold">{title}</CardTitle>
          <CardDescription className="text-base">
            {description ?? `Please log in or create an account ${actionText}.`}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" asChild className="w-full">
              <Link href={loginHref}>
                 Log in
           </Link>
            </Button>
            <Button asChild className="w-full">
              <Link href="/register">
                 Register
          </Link>
            </Button>
          </div>

          <Button
            variant="ghost"
            asChild
            className="w-full text-muted-foreground"
          >
            <Link href="/">
               Back to home
   </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
