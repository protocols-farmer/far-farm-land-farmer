// src/app/not-found.tsx
import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-screen w-full items-center bg-background px-4">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <p className="text-sm font-medium text-primary">404</p>
        <h1 className="break-words text-3xl font-bold leading-tight text-foreground md:text-4xl">
          Page not found
        </h1>
        <p className="text-base text-muted-foreground">
          The link may be broken, or the page has moved.
        </p>
        <div className="flex flex-col gap-3 pt-4 sm:flex-row">
          <Button asChild>
            <Link href="/">Go to the homepage</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/posts">Browse posts</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
