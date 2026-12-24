// src/components/layouts/pages/auth/GuestOnly.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMe } from "@/lib/features/auth/authQueries";

/**
 * Sends users who are already logged in away from login, register and forgot
 * password. It only checks on arrival, so the forms can still send people where they
 * need to go after a successful login or register. AuthInitializer renders the app
 * only once /auth/me answered, so the user is known here from the first render.
 */
export default function GuestOnly({ children }: { children: React.ReactNode }) {
  const { data: me } = useMe();
  const router = useRouter();
  const [wasLoggedInOnArrival] = useState(Boolean(me));

  useEffect(() => {
    if (wasLoggedInOnArrival) router.replace("/");
  }, [wasLoggedInOnArrival, router]);

  if (wasLoggedInOnArrival) return null;
  return <>{children}</>;
}
