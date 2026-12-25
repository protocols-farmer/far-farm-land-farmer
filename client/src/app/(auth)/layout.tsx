// src/app/(auth)/layout.tsx
//
// Each page picks its own guard: login, register and forgot-password are for guests
// (GuestOnly), verify-email needs a logged-in user, and a reset link works either way.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <main className="relative">{children}</main>;
}
