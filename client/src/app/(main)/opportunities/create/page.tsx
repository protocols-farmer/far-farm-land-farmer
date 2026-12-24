// src/app/opportunities/create/page.tsx
import CreateOpportunityPage from "@/components/layouts/pages/opportunities/CreateOpportunity";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Create new opportunity",
};

export default function CreateOpportunity() {
  return <CreateOpportunityPage />;
}
