//src/components/layouts/sidebar/MobileSidebar.tsx
"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTrigger,
  SheetClose,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import Logo from "@/components/shared/Logo";
import ChatUnreadBadge from "@/components/layouts/pages/chat/ChatUnreadBadge";
import { UserAccountNav } from "../header/UserAccountNav";
import { useMe } from "@/lib/features/auth/authQueries";
import { isAdminRole } from "@/lib/features/admin/adminQueries";

import { Menu, Home, Fence, Sprout, Pickaxe, Shovel, Wheat, Milk, Flower2, Tractor, CloudSun, MessageSquare, LayoutGrid, Bookmark, Heart, ChevronDown, User, Settings, Info, Mail, ArrowRight, GraduationCap, ShieldAlert } from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
}
interface CollapsibleNavSection {
  title: string;
  items: NavItem[];
}

const mainNav: NavItem[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/admin", label: "Admin", icon: Fence },
  { href: "/profile", label: "Profile", icon: User },
  { href: "/about", label: "About", icon: Info },
  { href: "/contact", label: "Contact", icon: Mail },
];

const contentSection: CollapsibleNavSection = {
  title: "Content",
  items: [
    { href: "/posts", label: "All posts", icon: LayoutGrid },
    { href: "/posts?category=PROJECT", label: "Projects", icon: Pickaxe },
    { href: "/posts?category=GUIDE", label: "Guides", icon: Sprout },
    { href: "/posts?category=BLOG", label: "Blogs", icon: Shovel },
    { href: "/posts?category=RESOURCE", label: "Resources", icon: Wheat },
    { href: "/posts?category=ARTICLE", label: "Articles", icon: Milk },
  ],
};

const communitySection: CollapsibleNavSection = {
  title: "Community",
  items: [
    { href: "/posts?category=SHOWCASE", label: "Showcases", icon: Flower2 },
    { href: "/posts?category=DISCUSSION", label: "Discussions", icon: MessageSquare },
    { href: "/opportunities", label: "Opportunities", icon: Tractor },
    { href: "/updates", label: "Updates", icon: CloudSun },
    { href: "/report-issue", label: "Report issue", icon: ShieldAlert },
    { href: "/chat", label: "Chat", icon: MessageSquare },
    { href: "/learn", label: "Learn", icon: GraduationCap },
  ],
};

const workspaceSection: CollapsibleNavSection = {
  title: "Workspace",
  items: [
    { href: "/posts/my", label: "My posts", icon: Pickaxe },
    { href: "/saved", label: "Saved posts", icon: Bookmark },
    { href: "/liked", label: "Liked posts", icon: Heart },
    { href: "/settings", label: "Settings", icon: Settings },
  ],
};

function matchesHref(href: string, pathname: string, search: URLSearchParams | null) {
  const [path, query] = href.split("?");
  if (path !== pathname) return false;
  const wanted = new URLSearchParams(query ?? "");
  const category = search?.get("category") ?? null;
  return (wanted.get("category") ?? null) === category;
}

const MobileNavLinkView = ({
  href,
  label,
  isActive,
}: {
  href: string;
  label: string;
  isActive: boolean;
}) => (
  <SheetClose asChild>
    <Link
      href={href}
      className={cn(
        "flex items-center px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground",
        isActive && "bg-muted font-semibold text-primary",
      )}
    >
      {label}
      {href === "/chat" && <ChatUnreadBadge className="ml-auto" />}
    </Link>
  </SheetClose>
);

const ActiveMobileNavLink = ({
  href,
  label,
  pathname,
}: NavItem & { pathname: string; nested?: boolean }) => {
  const search = useSearchParams();
  return <MobileNavLinkView href={href} label={label} isActive={matchesHref(href, pathname, search)} />;
};

const MobileNavLink = (props: NavItem & { pathname: string; nested?: boolean }) => (
  <Suspense fallback={<MobileNavLinkView href={props.href} label={props.label} isActive={props.pathname === props.href} />}>
    <ActiveMobileNavLink {...props} />
  </Suspense>
);

const CollapsibleNav = ({
  section,
  pathname,
}: {
  section: CollapsibleNavSection;
  pathname: string;
}) => (
  <Collapsible defaultOpen className="w-full">
    <CollapsibleTrigger className="group flex w-full items-center justify-between px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-primary">
      <span>{section.title}</span>
      <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent className="space-y-1 py-1 pl-4">
      {section.items.map((item) => (
        <MobileNavLink key={item.href} {...item} pathname={pathname} nested />
      ))}
    </CollapsibleContent>
  </Collapsible>
);

export default function MobileSidebar() {
  const pathname = usePathname();
  const { data: me } = useMe();
  const visibleMainNav = mainNav.filter((item) => item.href !== "/admin" || isAdminRole(me?.role));

  return (
    <div className="lg:hidden">
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="rounded-none">
            <Menu className="h-6 w-6" />
            <span className="sr-only">Toggle navigation menu</span>
          </Button>
        </SheetTrigger>
        {/* 🚜 VINTAGE CHANGE: Added border-r */}
        <SheetContent
          side="left"
          className="flex flex-col bg-background p-0 border-r border-border/80"
        >
          <SheetHeader className="h-16 shrink-0 border-b px-4 flex items-center">
            <SheetTitle className="sr-only">Main menu</SheetTitle>
            <SheetDescription className="sr-only">
              Navigate through the application pages.
            </SheetDescription>
            <SheetClose asChild>
              <Link href="/" className="flex items-center">
                <Logo />
              </Link>
            </SheetClose>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto">
            <nav className="flex flex-col gap-1 p-4">
              <SheetClose asChild>
                <Button
                  asChild
                  variant="default"
                  className="w-full mb-2 border border-primary/20"
                >
                  <Link href="/posts/create">
                    Create a post
                  </Link>
                </Button>
              </SheetClose>

              {visibleMainNav.map((item) => (
                <MobileNavLink key={item.href} {...item} pathname={pathname} />
              ))}
              <Separator className="my-2" />
              <CollapsibleNav section={contentSection} pathname={pathname} />
              <CollapsibleNav section={communitySection} pathname={pathname} />
              <Separator className="my-2" />
              <CollapsibleNav section={workspaceSection} pathname={pathname} />

              {/* Donations aren't set up yet: for now it leads to the Contact page. */}
              <div className="mt-6">
                <SheetClose asChild>
                  <Link
                    href="/contact"
                    title="Support Far Farm Land: however little, it helps. Get in touch."
                    className="group flex w-full items-center gap-2 border border-primary bg-primary/15 px-3 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
                  >
                    <span className="flex-1 truncate">Support us</span>
                    <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </SheetClose>
              </div>
            </nav>
          </div>

          <SheetFooter className="border-t p-4 shrink-0">
            <UserAccountNav />
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
