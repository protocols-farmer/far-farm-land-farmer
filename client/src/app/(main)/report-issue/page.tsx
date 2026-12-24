// src/app/(main)/report-issue/page.tsx
import { Metadata } from "next";
import ReportIssuePage from "@/components/layouts/pages/reports/ReportIssuePage";

export const metadata: Metadata = {
  title: "Report an issue",
  description: "Found a bug or a security problem? Let us know.",
};

export default function Page() {
  return <ReportIssuePage />;
}
