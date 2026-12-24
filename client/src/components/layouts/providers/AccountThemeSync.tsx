// src/components/layouts/providers/AccountThemeSync.tsx
//
// The theme saved on the account (User.theme) follows the member to every device: when
// someone logs in, or the page loads with them already logged in, their saved theme is
// applied once. After that the header's theme menu changes it (and saves it). Visitors
// keep the site default (dark) or whatever they picked on this device.
"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { useMe } from "@/lib/features/auth/authQueries";

export default function AccountThemeSync() {
  const { data: me } = useMe();
  const { setTheme } = useTheme();
  // Applied once per person: a later answer (e.g. after a quick double change in the
  // menu) must not switch the theme back.
  const appliedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!me) {
      appliedFor.current = null;
      return;
    }
    if (appliedFor.current === me.id) return;
    appliedFor.current = me.id;
    setTheme(me.theme);
  }, [me, setTheme]);

  return null;
}
