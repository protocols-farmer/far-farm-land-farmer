// src/components/layouts/pages/home/HeroSection.tsx
// Full-width hero: the milk-pouring film plays darkened behind the title.
// On wide screens the title sits on the left and the notice on the right;
// below that the notice stacks under the title.
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/features/auth/authQueries";

const HERO_VIDEO_URL =
  "https://res.cloudinary.com/dhr9zmb3i/video/upload/v1797164966/Farmer_Pouring_Milk_GIF_osum8o.webm";

export default function HeroSection({ notice }: { notice: React.ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const { data: currentUser } = useMe();
  const [isVideoLoaded, setIsVideoLoaded] = useState(false);

  // The server-rendered <video> starts loading before React hydrates, so its
  // loadeddata event can fire before any handler exists. Check readyState on
  // mount too, and nudge playback in case autoplay was deferred. People who
  // ask for reduced motion get the first frame as a still.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const markLoaded = () => setIsVideoLoaded(true);
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      queueMicrotask(markLoaded);
    } else {
      video.addEventListener("loadeddata", markLoaded, { once: true });
      video.addEventListener("canplay", markLoaded, { once: true });
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      video.pause();
    } else {
      video.play().catch(() => {});
    }
    return () => {
      video.removeEventListener("loadeddata", markLoaded);
      video.removeEventListener("canplay", markLoaded);
    };
  }, []);

  return (
    <section
      aria-labelledby="hero-title"
      className="relative -mx-4 -mt-4 overflow-hidden md:-mx-6 md:-mt-6 lg:-mx-8 lg:-mt-8"
    >
      {/* Background: still image until the film loads, then the film. */}
      <div aria-hidden className="absolute inset-0">
        <Image
          src="/images/background.webp"
          alt=""
          fill
          preload
          sizes="100vw"
          className="object-cover sepia-[0.3]"
        />
        <video
          ref={videoRef}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ease-in-out",
            isVideoLoaded ? "opacity-100" : "opacity-0",
          )}
        >
          <source src={HERO_VIDEO_URL} type="video/webm" />
        </video>

        {/* Wash in the theme's page colour (dark brown or cream), heavier behind the title, fading into the page. */}
        <div className="absolute inset-0 bg-background/65" />
        <div className="absolute inset-0 bg-gradient-to-r from-background/75 via-background/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-background to-transparent" />
      </div>

      <div className="relative z-10 mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:py-14 md:min-h-[min(72svh,760px)] md:px-6 md:py-20 lg:px-8 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] xl:gap-14">
        {/* Container units let the title fill its column on one line. */}
        <div className="@container">
          <h1
            id="hero-title"
            style={{ fontSize: "min(10.5cqw, 7.5rem)" }}
            className="whitespace-nowrap font-mobalys leading-none text-foreground dark:drop-shadow-lg"
          >
            Far Farm Land
          </h1>
          <p className="mt-4 max-w-xl font-display text-lg italic text-foreground/85 sm:mt-6 md:text-xl lg:text-2xl">
            Share what you know, log how you got there, and read what others
            found along the way.
          </p>

          <div className="mt-6 flex flex-col gap-3 sm:mt-8 sm:flex-row">
            <Button size="lg" asChild className="min-w-44">
              <Link href={currentUser ? "/posts/create" : "/register"}>
                Create a post
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              asChild
              className="min-w-44 backdrop-blur-sm"
            >
              <Link href="/posts">Explore posts</Link>
            </Button>
          </div>
        </div>

        <div className="w-full max-w-xl xl:max-w-none">{notice}</div>
      </div>
    </section>
  );
}
