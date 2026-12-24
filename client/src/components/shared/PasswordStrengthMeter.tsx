// src/components/shared/PasswordStrengthMeter.tsx
"use client";

import { cn } from "@/lib/utils";

// Information only: it never blocks the form. The only hard rules are the server's
// (8-128 characters, not found in a known data breach). Length matters most, so the
// score follows length; mixing kinds of characters adds a little.
const scorePassword = (password: string): number => {
  const length = Array.from(password).length;
  if (length === 0) return 0;
  if (length < 8) return 1;

  let score = 2;
  if (length >= 12) score = 3;
  if (length >= 16) score = 4;

  let kinds = 0;
  if (/\p{Ll}/u.test(password)) kinds++;
  if (/\p{Lu}/u.test(password)) kinds++;
  if (/\p{N}/u.test(password)) kinds++;
  if (/[^\p{L}\p{N}]/u.test(password)) kinds++;
  if (kinds >= 3) score++;

  return Math.min(score, 4);
};

const LABELS = [
  { label: "Required", color: "text-muted-foreground" },
  { label: "Too short", color: "text-red-500" },
  { label: "Fair", color: "text-orange-500" },
  { label: "Good", color: "text-yellow-500" },
  { label: "Strong", color: "text-green-500" },
];

export default function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const score = scorePassword(password);

  const levels = [
    { color: "bg-muted", width: "w-1/4" },
    { color: "bg-muted", width: "w-1/4" },
    { color: "bg-muted", width: "w-1/4" },
    { color: "bg-muted", width: "w-1/4" },
  ];
  if (score >= 1) levels[0].color = "bg-red-500";
  if (score >= 2) levels[1].color = "bg-orange-500";
  if (score >= 3) levels[2].color = "bg-yellow-500";
  if (score >= 4) levels[3].color = "bg-green-500";

  return (
    <div className="pt-1">
      <div className="flex h-1.5 w-full overflow-hidden mt-2 gap-1">
        {levels.map((level, index) => (
          <div
            key={index}
            className={cn("h-full transition-all duration-300", level.width, level.color)}
          />
        ))}
      </div>
      <p className={cn("text-xs mt-1 font-semibold ", LABELS[score].color)}>
        Strength: {LABELS[score].label}
      </p>
      <p className="text-xs mt-0.5 text-muted-foreground">
        Longer is stronger: a few random words work well.
      </p>
    </div>
  );
}
