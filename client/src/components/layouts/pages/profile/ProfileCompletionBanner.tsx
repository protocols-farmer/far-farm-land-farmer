//src/components/pages/profile/ProfileCompletionBanner.tsx
"use client";

import React, { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import Link from "next/link";
import type { User } from "@/lib/features/auth/authTypes";

interface ProfileCompletionBannerProps {
  user: User;
  canEdit: boolean;
  onEdit: () => void;
}

export default function ProfileCompletionBanner({
  user,
  canEdit,
  onEdit,
}: ProfileCompletionBannerProps) {
  const completionData = useMemo(() => {
    const fields = [
      // New accounts get a display name made from the email, so this counts as done
      // once it is set at all.
      { label: "Display name", weight: 15, completed: !!user.displayName },
      { label: "Bio", weight: 15, completed: !!user.bio },
      { label: "Location", weight: 10, completed: !!user.location },
      { label: "Title", weight: 10, completed: !!user.title },
      {
        label: "Profile picture",
        weight: 15,
        completed: !!user.avatarUrl,
      },
      {
        label: "Cover banner",
        weight: 10,
        completed: !!user.bannerUrl,
      },
      {
        label: "Social links",
        weight: 15,
        completed: !!(user.githubUrl || user.xUrl || user.websiteUrl),
      },
      { label: "Email verified", weight: 10, completed: user.emailVerified },
    ];

    const totalScore = fields.reduce(
      (acc, f) => acc + (f.completed ? f.weight : 0),
      0,
    );
    const remainingFields = fields.filter((f) => !f.completed);

    return {
      score: totalScore,
      remaining: remainingFields,
    };
  }, [user]);

  // A finished profile needs no banner.
  if (completionData.score >= 100) return null;

  return (
    <div className="relative overflow-hidden border border-primary/20 p-6 mb-10 group shadow-sm">
      {/* Visual Decoration */}
      <div className="absolute -right-12 -top-12 h-40 w-40 bg-primary/5 blur-3xl group-hover:bg-primary/10 transition-all duration-700" />

      <div className="flex flex-col md:flex-row items-center gap-8 relative z-10">
        {/* Progress Wheel */}
        <div className="flex flex-col items-center justify-center space-y-2 shrink-0">
          <div className="relative h-20 w-20 flex items-center justify-center">
            <svg className="h-20 w-20 -rotate-90">
              <circle
                cx="40"
                cy="40"
                r="36"
                stroke="currentColor"
                strokeWidth="6"
                fill="transparent"
                className="text-muted/20"
              />
              <circle
                cx="40"
                cy="40"
                r="36"
                stroke="currentColor"
                strokeWidth="6"
                fill="transparent"
                strokeDasharray={226}
                strokeDashoffset={226 - (226 * completionData.score) / 100}
                className="text-primary transition-all duration-1000 ease-in-out"
                strokeLinecap="round"
              />
            </svg>
            <span className="absolute text-xl font-bold tabular-nums">
              {completionData.score}%
            </span>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-4 w-full text-center md:text-left">
          <div>
            <h3 className="text-xl font-bold text-foreground flex items-center justify-center md:justify-start gap-2">
              Finish your profile
            </h3>
            <p className="text-muted-foreground text-sm mt-1">
              Follow these steps to customize your profile and unlock full
              presence.
            </p>
          </div>

          <div className="space-y-3">
            <Progress value={completionData.score} className="h-2 bg-muted" />
            <div className="flex flex-wrap justify-center md:justify-start gap-2">
              {completionData.remaining.map((item) => (
                <div
                  key={item.label}
                  className="px-2.5 py-1 bg-primary/5 border border-primary/10 text-xs font-bold text-muted-foreground flex items-center gap-1.5"
                >
                  {item.label}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Action Button */}
        {canEdit ? (
          <Button
            onClick={onEdit}
            size="lg"
            className="px-8 font-bold transition-transform shrink-0"
          >
            Customize
          </Button>
        ) : (
          <Button
            asChild
            size="lg"
            className="px-8 font-bold transition-transform shrink-0"
          >
            <Link href="/verify-email">Verify email first</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
