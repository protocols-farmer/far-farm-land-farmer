//src/components/shared/AccessDenied.tsx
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

export default function AccessDenied() {
  return (
    <Card className="w-full max-w-md border-destructive/20 bg-card/50 backdrop-blur-md">
      <CardHeader className="text-center pt-8">
        <CardTitle className="text-lg font-semibold">
          Access denied</CardTitle>
        <CardDescription className="text-base mt-2 px-4">
          You do not have the required permissions to access the
          <span className="font-bold text-foreground block mt-1">
            admin area.
          </span>
        </CardDescription>
      </CardHeader>

      <CardContent className="p-8 pt-0">
        <Button
          variant="default"
          asChild
          className="w-full h-11 text-base font-semibold shadow-sm"
        >
          <Link href="/">
             Return to safety</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
