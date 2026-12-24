//src/app/(main)/contact/page.tsx
import type { Metadata } from "next";
import Contact from "@/components/layouts/pages/contact/Contact";

export const metadata: Metadata = {
  title: "Contact",
  description: "Get in touch with the Far Farm Land team.",
};

export default function ContactPage() {
  return <Contact />;
}
