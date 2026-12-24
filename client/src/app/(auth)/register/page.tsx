//src/app/(auth)/register/page.tsx
import type { Metadata } from "next";
import RegisterForm from "@/components/layouts/pages/auth/Register";
import GuestOnly from "@/components/layouts/pages/auth/GuestOnly";

export const metadata: Metadata = { title: "Register" };

export default function RegisterPage() {
  return (
    <GuestOnly>
      <RegisterForm />
    </GuestOnly>
  );
}
