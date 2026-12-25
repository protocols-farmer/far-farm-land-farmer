//src/app/(main)/layout.tsx
import Header from "@/components/layouts/header/Header";
import Sidebar from "@/components/layouts/sidebar/Sidebar";
import Footer from "@/components/layouts/footer/Footer";
import MobileBottomBar from "@/components/layouts/sidebar/MobileBottomBar";
import SitePathTracker from "@/components/layouts/chat/SitePathTracker";
import { Suspense } from "react";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex flex-1 flex-col min-w-0">
        <div className="sticky z-40" style={{ top: "var(--maintenance-banner-h, 0px)" }}>
          <Header />
        </div>
        <main className="flex-1 p-4 md:p-6 lg:p-8">{children}</main>
        <Footer />
      </div>
      <MobileBottomBar />
      {/* Remembers the page, for chat's "Back to site". */}
      <Suspense fallback={null}>
        <SitePathTracker />
      </Suspense>
    </div>
  );
}
