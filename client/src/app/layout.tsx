//src/app/layout.tsx
import type { Metadata, Viewport } from "next";
import { Comfortaa, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import { Toaster } from "react-hot-toast";
import "./globals.css";
import { ThemeProvider } from "@/components/layouts/providers/ThemeProvider";
import AccountThemeSync from "@/components/layouts/providers/AccountThemeSync";
import QueryProvider from "@/components/layouts/providers/QueryProvider";
import { AuthModal } from "@/components/layouts/providers/AuthModal";
import Background from "@/components/layouts/pages/home/Background";
import { SvgSpriteDefs } from "@/components/shared/flourishes";
import MaintenanceGuard from "@/components/shared/MaintenanceGuard";
import AuthInitializer from "@/components/layouts/providers/AuthInitializer";
import { WebSocketProvider } from "@/components/layouts/providers/WebSocketContext";
import { SITE_URL } from "@/lib/utils/url";

// Comfortaa is the site-wide text font; Geist Mono stays for code.
const comfortaa = Comfortaa({
  variable: "--font-comfortaa",
  subsets: ["latin"],
  display: "swap",
});
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const mobalys = localFont({
  src: "./font/Mobalys-Regular.ttf",
  variable: "--font-mobalys",
  display: "swap",
});

const siteConfig = {
  name: "Far Farm Land",
  description:
    "Far Farm Land is a knowledge-sharing community and learning platform to publish projects, guides, blogs, discussions, opportunities, and study together in classes and personal libraries.",
  url: SITE_URL,
  author: "Protocols Farmer",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: siteConfig.name,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  keywords: [
    "Far Farm Land",
    "Knowledge Sharing Community",
    "Project Journey",
    "Developer Guides",
    "Technical Blogs",
    "Study Classes",
    "Personal Study Library",
    "Tech Opportunities",
    "Human-Made Content",
  ],
  authors: [{ name: siteConfig.author }],
  creator: siteConfig.author,

  // The share image comes from src/app/opengraph-image.png (file convention).
  openGraph: {
    type: "website",
    locale: "en_US",
    url: siteConfig.url,
    title: siteConfig.name,
    description: siteConfig.description,
    siteName: siteConfig.name,
  },

  twitter: {
    card: "summary_large_image",
    title: siteConfig.name,
    description: siteConfig.description,
    creator: "@protocolsfarmer",
  },

  // The tab icon comes from src/app/icon.ico (file convention).
  icons: {
    apple: "/favicon/apple-touch-icon.png",
  },

  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },

  // Search Engine Verification
  // verification: {
  //   google: "your-google-verification-code",
  // },
  other: {
    "ai-content": "none",
    "robots-content": "noarchive",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${comfortaa.variable} ${geistMono.variable} ${mobalys.variable}`}
      suppressHydrationWarning
    >
      <body className="antialiased min-h-screen font-sans selection:bg-primary/30">
        <Background />
        <QueryProvider>
          <ThemeProvider
            attribute="class"
            defaultTheme="dark"
            enableSystem
            disableTransitionOnChange
          >
            <Toaster position="top-center" reverseOrder={false} />
            <AccountThemeSync />
            <MaintenanceGuard>
              <AuthInitializer>
                <WebSocketProvider>
                  <SvgSpriteDefs />
                  <div className="relative">{children}</div>
                </WebSocketProvider>
              </AuthInitializer>
            </MaintenanceGuard>
            <AuthModal />
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
