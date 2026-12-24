//src/components/layouts/footer/Footer.tsx
"use client";

import { formatVersion } from "@/lib/utils";
import React from "react";
import Link from "next/link";
import { useLatestVersion } from "@/lib/features/updates/updateQueries";
import { FaEnvelope, FaWhatsapp, FaGithub } from "react-icons/fa";
import { FaXTwitter } from "react-icons/fa6";
import { ArrowUpRight } from "lucide-react";

const links = {
  explore: [
    { href: "/posts?category=PROJECT", label: "Projects" },
    { href: "/posts?category=BLOG", label: "Blogs" },
    { href: "/posts?category=RESOURCE", label: "Resources" },
    { href: "/posts?category=ARTICLE", label: "Articles" },
    { href: "/posts?category=GUIDE", label: "Guides" },
    { href: "/posts?category=SHOWCASE", label: "Showcases" },
  ],
  community: [
    { href: "/posts?category=DISCUSSION", label: "Discussions" },
    { href: "/opportunities", label: "Opportunities" },
    { href: "/updates", label: "Updates" },
    { href: "/posts/create", label: "Create something" },
    { href: "/contact", label: "Contact" },
  ],
  legal: [
    { href: "/privacy", label: "Privacy policy" },
    { href: "/terms", label: "Terms of service" },
    { href: "/aup", label: "Acceptable use policy" },
    { href: "/security", label: "Security" },
  ],
};

const socialLinks = [
  { href: "https://x.com/protocolsfarmer", icon: FaXTwitter, label: "X" },
  { href: "mailto:protocolsfarmer@gmail.com", icon: FaEnvelope, label: "Email" },
  { href: "https://wa.me/250790931024", icon: FaWhatsapp, label: "WhatsApp" },
  // { href: "https://github.com/biooids", icon: FaGithub, label: "GitHub" },
];

export default function Footer() {
  const currentYear = new Date().getFullYear();
  const { data: versionData } = useLatestVersion();
  // Like the header: only a version the team really published; none yet -> "Updates".
  const displayVersion = versionData?.version ? formatVersion(versionData.version) : null;

  return (
    <footer className="w-full border-t bg-background">
      <div className="container mx-auto px-4 py-12 md:py-16">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-4">
          <div className="lg:col-span-1 space-y-6">
            <div className="space-y-4">
              <h2 className="text-xl font-bold">
                Far Farm Land
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                A place to share what you build, write about what you learn and find people to work with.
              </p>
            </div>

            <div className="flex gap-4">
              {socialLinks.map((social) => (
                <Link
                  key={social.label}
                  href={social.href}
                  target="_blank"
                  className="p-2 bg-muted/50 text-muted-foreground hover:text-primary hover:bg-primary/10 transition-all"
                >
                  <span className="sr-only">{social.label}</span>
                  <social.icon className="h-5 w-5" />
                </Link>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-3">
            <div>
              <p className="text-sm font-bold text-foreground mb-6">
                Explore
              </p>
              <ul className="space-y-3">
                {links.explore.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-muted-foreground transition-colors hover:text-primary flex items-center group"
                    >
                      {link.label}
                      <ArrowUpRight className="h-3 w-3 ml-1 opacity-0 -translate-y-1 group-hover:opacity-100 transition-all" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-sm font-bold text-foreground mb-6">
                Community
              </p>
              <ul className="space-y-3">
                {links.community.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-muted-foreground transition-colors hover:text-primary flex items-center group"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="text-sm font-bold text-foreground mb-6">
                Legal
              </p>
              <ul className="space-y-3">
                {links.legal.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-muted-foreground transition-colors hover:text-primary"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-16 pt-8 border-t flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-6">
            <p className="text-xs text-muted-foreground">
              &copy; {currentYear} Far Farm Land.
            </p>
            <div className="h-4 w-px bg-border hidden md:block" />
            <p className="text-xs text-muted-foreground font-medium">
              Crafted by New Nucleotide under open source license, <br /> by creators
              for creators.
            </p>
          </div>

          <Link
            href={versionData?.updateId ? `/updates/${versionData.updateId}` : "/updates"}
            className="group flex items-center gap-2 px-3 py-1 bg-muted/50 border border-border/50 hover:border-primary/30 transition-all"
          >
            <span className="text-xs font-bold text-muted-foreground group-hover:text-primary transition-colors">
              {displayVersion ? `Version : ${displayVersion}` : "Updates"}
            </span>
          </Link>
        </div>
      </div>
    </footer>
  );
}
