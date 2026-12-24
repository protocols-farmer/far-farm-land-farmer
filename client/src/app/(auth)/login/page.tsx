//src/app/(auth)/login/page.tsx
import type { Metadata } from "next";
import LoginForm from "@/components/layouts/pages/auth/Login";
import GuestOnly from "@/components/layouts/pages/auth/GuestOnly";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <GuestOnly>
      <LoginForm />
    </GuestOnly>
  );
}
