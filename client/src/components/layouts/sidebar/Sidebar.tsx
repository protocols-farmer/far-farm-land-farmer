//src/components/layouts/sidebar/Sidebar.tsx
"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Home, Sprout, Tractor, Wheat, Fence, Shovel, Flower2, MessageSquare, Bookmark, Heart, ChevronDown, ChevronLeft, ChevronRight, Plus, User, BookAIcon, Settings, LayoutGrid, CloudSun, Pickaxe, Milk, ShieldAlert, Terminal, Mail, ArrowRight, GraduationCap } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import Logo from "@/components/shared/Logo";
import { useMe } from "@/lib/features/auth/authQueries";
import { isAdminRole } from "@/lib/features/admin/adminQueries";
import { Separator } from "@/components/ui/separator";
import ChatUnreadBadge from "@/components/layouts/pages/chat/ChatUnreadBadge";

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
  { href: "/about", label: "About", icon: BookAIcon },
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
    { href: "/chat", label: "Chat", icon: Terminal },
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

/** Matches the path and, for links like /posts?category=GUIDE, the query too. */
function matchesHref(href: string, pathname: string, search: URLSearchParams | null) {
  const [path, query] = href.split("?");
  if (path !== pathname) return false;
  const wanted = new URLSearchParams(query ?? "");
  const category = search?.get("category") ?? null;
  return (wanted.get("category") ?? null) === category;
}

type NavLinkProps = NavItem & {
  pathname: string;
  isCollapsed: boolean;
  /** Sub-items only show their icon when the sidebar is collapsed. */
  nested?: boolean;
};

const NavLinkView = ({
  href,
  label,
  icon: Icon,
  isCollapsed,
  nested,
  isActive,
}: NavLinkProps & { isActive: boolean }) => (
  <TooltipProvider delayDuration={0}>
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href}
          className={cn(
            "group/navlink relative flex items-center gap-3 px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            isCollapsed && "justify-center w-12 h-12",
            isActive && "bg-accent font-semibold text-foreground",
          )}
        >
          <div
            className={cn(
              "absolute left-0 h-0 w-1 bg-primary transition-all duration-300",
              isActive ? "h-6" : "group-hover/navlink:h-4",
            )}
          />
          {isCollapsed && <Icon className="h-5 w-5" />}
          <span className={cn("truncate", isCollapsed && "hidden")}>{label}</span>
          {/* Unread direct messages and mentions. */}
          {href === "/chat" && (
            <ChatUnreadBadge className={cn(isCollapsed ? "absolute right-0.5 top-0.5 h-4 min-w-4 px-1 text-[10px]" : "ml-auto")} />
          )}
        </Link>
      </TooltipTrigger>
      {isCollapsed && <TooltipContent side="right">{label}</TooltipContent>}
    </Tooltip>
  </TooltipProvider>
);

const ActiveNavLink = (props: NavLinkProps) => {
  const search = useSearchParams();
  return <NavLinkView {...props} isActive={matchesHref(props.href, props.pathname, search)} />;
};

// useSearchParams needs a Suspense boundary; the fallback is the same link, not highlighted.
const NavLink = (props: NavLinkProps) => (
  <Suspense fallback={<NavLinkView {...props} isActive={props.pathname === props.href} />}>
    <ActiveNavLink {...props} />
  </Suspense>
);

const CollapsibleNav = ({
  section,
  pathname,
  isCollapsed,
}: {
  section: CollapsibleNavSection;
  pathname: string;
  isCollapsed: boolean;
}) => {
  if (isCollapsed) {
    return (
      <div className="flex flex-col gap-1">
        {section.items.map((item) => (
          <NavLink
            key={item.href}
            {...item}
            pathname={pathname}
            isCollapsed={isCollapsed}
          />
        ))}
      </div>
    );
  }
  return (
    <Collapsible defaultOpen className="w-full">
      <CollapsibleTrigger
        className={cn(
          "group/trigger flex w-full items-center gap-3 px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
        )}
      >
        <span className="truncate">{section.title}</span>
        <ChevronDown className="ml-auto h-4 w-4 transition-transform duration-200 group-data-[state=open]/trigger:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-1 py-1 pl-4">
        {section.items.map((item) => (
          <NavLink
            key={item.href}
            {...item}
            pathname={pathname}
            isCollapsed={isCollapsed}
            nested
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
};

export default function Sidebar() {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const pathname = usePathname();
  const { data: me } = useMe();
  // The Admin link is only for admins (the admin pages and the API check again).
  const visibleMainNav = mainNav.filter((item) => item.href !== "/admin" || isAdminRole(me?.role));

  return (
    <aside
      style={{
        top: "var(--maintenance-banner-h, 0px)",
        height: "calc(100vh - var(--maintenance-banner-h, 0px))",
      }}
      className={cn(
        "group sticky hidden lg:flex flex-col border-r border-border/80 bg-background transition-all duration-300 ease-in-out z-40 overflow-visible",
        isCollapsed ? "w-20" : "w-64",
      )}
    >
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className={cn(
                " absolute -right-4 top-1/2 -translate-y-1/2 h-8 w-8 z-50 transition-all ",
                "hidden lg:flex items-center justify-center bg-background",

                "border  border-border/80 hover:border-primary/60 hover:bg-muted shadow-sm overflow-visible",
              )}
              onClick={() => setIsCollapsed(!isCollapsed)}
            >
              <div className="absolute -top-[2px] -left-[2px] w-2 h-2 border-t-[1.5px] border-l-[1.5px] border-primary/60" />
              <div className="absolute -bottom-[2px] -right-[2px] w-2 h-2 border-b-[1.5px] border-r-[1.5px] border-primary/60" />

              <div className="absolute inset-1 border border-dashed border-primary/10 pointer-events-none" />

              {isCollapsed ? (
                <ChevronRight className="h-4 w-4 text-primary/80" />
              ) : (
                <ChevronLeft className="h-4 w-4 text-primary/80" />
              )}
              <span className="sr-only">Toggle sidebar</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent
            side="right"
            className="border font-bold text-xs"
          >
            {isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <div className="flex h-16 shrink-0 items-center justify-center border-b px-4">
        <Link href="/">
          <Logo isCollapsed={isCollapsed} />
        </Link>
      </div>

      <div
        className={cn(
          "flex-1 overflow-y-auto py-4 px-3",
          "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent",
          "[&::-webkit-scrollbar-thumb]: [&::-webkit-scrollbar-thumb]:bg-transparent",
          "group-hover:[&::-webkit-scrollbar-thumb]:bg-primary/20 hover:[&::-webkit-scrollbar-thumb]:bg-primary/40 transition-colors",
        )}
      >
        <div className="mb-4">
          <TooltipProvider delayDuration={0}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  asChild
                  variant="default"
                  className={cn(
                    "w-full transition-all duration-300 border border-primary/20",
                    isCollapsed ? "w-12 h-12 p-0 mx-auto" : "px-4",
                  )}
                >
                  <Link href="/posts/create">
                    {isCollapsed ? (
                      <Plus className="h-5 w-5" />
                    ) : (
                      <span className="font-bold">Create a post</span>
                    )}
                  </Link>
                </Button>
              </TooltipTrigger>
              {isCollapsed && (
                <TooltipContent side="right">Create new post</TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        </div>

        <nav className="flex flex-col gap-1">
          {visibleMainNav.map((item) => (
            <NavLink
              key={item.href}
              {...item}
              pathname={pathname}
              isCollapsed={isCollapsed}
            />
          ))}

          <Separator className="my-4 opacity-50" />

          <CollapsibleNav
            section={contentSection}
            pathname={pathname}
            isCollapsed={isCollapsed}
          />
          <div className="mt-2" />
          <CollapsibleNav
            section={communitySection}
            pathname={pathname}
            isCollapsed={isCollapsed}
          />

          <Separator className="my-4 opacity-50" />

          <CollapsibleNav
            section={workspaceSection}
            pathname={pathname}
            isCollapsed={isCollapsed}
          />
        </nav>
      </div>

      {!isCollapsed && (
        <div className="px-3 py-3 border-t mt-auto shrink-0">
          {/* Donations aren't set up yet: for now it leads to the Contact page. */}
          <Link
            href="/contact"
            title="Support Far Farm Land: however little, it helps. Get in touch."
            className="group flex w-full items-center gap-2 border border-primary bg-primary/15 px-3 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            <span className="flex-1 truncate">Support us</span>
            <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      )}
    </aside>
  );
}
