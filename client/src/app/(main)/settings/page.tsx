// src/app/(main)/settings/page.tsx
import { Suspense } from "react";
import EmailSettingsForm from "@/components/layouts/pages/settings/EmailSettingsForm";
import InAppNotificationSettings from "@/components/layouts/pages/settings/InAppNotificationSettings";
import AccountSecuritySettings from "@/components/layouts/pages/settings/AccountSecuritySettings";
import { LinkResultNotice } from "@/components/layouts/pages/settings/ConnectedAccounts";
import { Page, PageHeader } from "@/components/shared/Page";

export const metadata = {
  title: "Settings",
  description: "Manage your account preferences and notification settings.",
};

export default function SettingsPage() {
  return (
    <Page width="narrow">
      <PageHeader
        title="Account settings"
        description="Your email, logins and devices, and how we contact you."
      />
      {/* Reads ?linked= / ?linkError= after connecting Google or GitHub. */}
      <Suspense fallback={null}>
        <LinkResultNotice />
      </Suspense>
      <div className="space-y-6">
        <AccountSecuritySettings />
        <InAppNotificationSettings />
        <EmailSettingsForm />
      </div>
    </Page>
  );
}
