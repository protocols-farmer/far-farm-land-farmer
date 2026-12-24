// src/app/(main)/unsubscribe/page.tsx
import { Suspense } from "react";
import UnsubscribePage from "@/components/layouts/pages/unsubscribe/UnsubscribePage";

export const metadata = {
  title: "Unsubscribe",
  description: "Stop an email from Far Farm Land.",
};

export default function Page() {
  // useSearchParams (the token) needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <UnsubscribePage />
    </Suspense>
  );
}
