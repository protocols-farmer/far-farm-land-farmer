// src/components/layouts/pages/settings/AccountSecuritySettings.tsx
"use client";

import React from "react";
import { useMe } from "@/lib/features/auth/authQueries";
import EmailAddressSettings from "./EmailAddressSettings";
import ConnectedAccounts from "./ConnectedAccounts";
import ActiveSessions from "./ActiveSessions";

/** Email address, connected accounts and devices. Guests see nothing here: the
 *  notifications card below already shows them the "log in" prompt. */
export default function AccountSecuritySettings() {
  const { data: me } = useMe();
  if (!me) return null;

  return (
    <>
      <EmailAddressSettings user={me} />
      <ConnectedAccounts user={me} />
      <ActiveSessions />
    </>
  );
}
