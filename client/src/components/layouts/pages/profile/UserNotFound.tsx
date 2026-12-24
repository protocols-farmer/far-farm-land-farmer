// src/components/pages/profile/UserNotFound.tsx
"use client";

import React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Search } from "lucide-react";

interface UserNotFoundProps {
  username?: string;
}

export default function UserNotFound({ username }: UserNotFoundProps) {
  return (
    <div className="container mx-auto py-20 flex justify-center">
      <Card className="w-full max-w-lg border-dashed border">
        <CardContent className="flex flex-col items-center justify-center p-12 text-center">

          <h2 className="text-xl font-semibold">
            Wanderer not found</h2>
          <p className="text-muted-foreground mt-2 mb-8">
            The user{" "}
            <span className="font-semibold text-foreground">
              @{username}
            </span>{" "}
            has either changed their name or never existed in these guilds.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 w-full justify-center">
            <Button variant="outline" asChild>
              <Link href="/">
                 Back to home
     </Link>
            </Button>
            <Button asChild>
              <Link href="/posts">
                 Search members
   </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
