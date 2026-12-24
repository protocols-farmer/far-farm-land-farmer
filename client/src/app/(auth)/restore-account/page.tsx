//src/app/(auth)/restore-account/page.tsx
import type { Metadata } from "next";
import GuestOnly from "@/components/layouts/pages/auth/GuestOnly";
import RestoreAccount from "@/components/layouts/pages/auth/RestoreAccount";

export const metadata: Metadata = { title: "Keep your account" };

export default function RestoreAccountPage() {
  return (
    <GuestOnly>
      <RestoreAccount />
    </GuestOnly>
  );
}
