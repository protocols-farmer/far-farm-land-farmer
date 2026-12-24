// src/app/(main)/admin/settings/page.tsx
import AdminSettingsPage from "@/components/layouts/pages/admin/settings/Settings";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin: system settings",
};
function page() {
  return <AdminSettingsPage />;
}
export default page;
