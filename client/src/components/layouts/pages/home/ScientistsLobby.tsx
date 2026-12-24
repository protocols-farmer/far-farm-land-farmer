// src/components/layouts/pages/home/ScientistsLobby.tsx
// A dark stage with one scientist in the spotlight and a strip of portraits
// below to switch between them.
"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { FormulaBackdrop, PortraitPlaceholder, SectionHeading, type } from "./ArchiveDecor";
import { scientists, type Scientist } from "./scientists";

function Portrait({ scientist, sizes }: { scientist: Scientist; sizes: string }) {
  return scientist.portrait ? (
    <Image
      src={scientist.portrait}
      alt={`Portrait of ${scientist.name}`}
      fill
      sizes={sizes}
      className="object-cover grayscale sepia-[0.4] contrast-125"
    />
  ) : (
    <PortraitPlaceholder name={scientist.name} />
  );
}

export default function ScientistsLobby() {
  const [index, setIndex] = useState(0);
  const stripRef = useRef<HTMLDivElement>(null);
  const current = scientists[index];
  const count = scientists.length;

  const go = (step: number) => setIndex((i) => (i + step + count) % count);

  // Keep the active thumbnail visible in the strip without scrolling the page.
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = strip?.children[index] as HTMLElement | undefined;
    if (!strip || !thumb) return;
    const target = thumb.offsetLeft - (strip.clientWidth - thumb.clientWidth) / 2;
    strip.scrollTo({ left: target, behavior: "smooth" });
  }, [index]);

  return (
    <section
      aria-labelledby="lobby-title"
      aria-roledescription="carousel"
      className="spotlight-stage relative -mx-4 overflow-hidden px-4 py-12 text-foreground sm:py-16 md:-mx-6 md:px-6 md:py-24 lg:-mx-8 lg:px-8"
    >
      <FormulaBackdrop />
      <div aria-hidden className="spotlight-cone absolute left-[30%] top-0 hidden h-full w-[42rem] -translate-x-1/2 md:block" />

      <div className="relative mx-auto max-w-6xl">
        <SectionHeading id="lobby-title" title="The Lobby of Minds" />

        {/* Featured scientist. The key restarts the fade on each change. */}
        <div aria-live="polite">
        <article
          key={current.id}
          aria-label={`${index + 1} of ${count}: ${current.name}`}
          className="mt-6 grid animate-fade-in-up items-center gap-6 sm:gap-8 md:mt-10 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-14"
        >
          <div className="relative w-full max-w-[11rem] sm:max-w-[15rem] md:max-w-sm">
            <div className="relative aspect-[4/5] w-full border-[6px] border-accent sm:border-[10px] shadow-2xl outline outline-1 outline-offset-4 outline-primary/40">
              <Portrait scientist={current} sizes="(max-width: 768px) 90vw, 400px" />
            </div>
            {/* Light pooling on the floor. */}
            <div aria-hidden className="mx-auto mt-5 h-4 w-3/4 bg-[radial-gradient(ellipse,color-mix(in_oklch,var(--primary)_30%,transparent),transparent_70%)]" />
          </div>

          <div className="space-y-4 md:space-y-5">
            <div>
              <h3 className={type.h3}>
                {current.name}
              </h3>
              <p className="mt-2 text-base text-primary">
                {current.field}
                <span className="text-muted-foreground"> : {current.years}</span>
              </p>
            </div>

            <p className={cn(type.lead, "font-bold text-foreground")}>
              {current.discovery}
            </p>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              {current.whyItMattered}
            </p>

            <blockquote className="max-w-xl pt-2">
              <p className={cn(type.lead, "leading-relaxed text-foreground")}>
                “{current.quote}”
              </p>
              <footer className="mt-2 text-sm text-muted-foreground">
                — {current.quoteSource}
              </footer>
            </blockquote>
          </div>
        </article>
        </div>

        {/* Thumbnail strip. */}
        <div className="mt-8 flex items-center gap-2 sm:gap-3 md:mt-14">
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous scientist"
            className="grid h-9 w-9 shrink-0 place-items-center sm:h-11 sm:w-11 border border-primary/40 text-primary transition-colors hover:bg-primary/10"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div
            ref={stripRef}
            role="group"
            aria-label="Choose a scientist"
            className="relative flex flex-1 snap-x gap-3 overflow-x-auto px-1 py-2 [scrollbar-width:none]"
          >
            {scientists.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setIndex(i)}
                aria-pressed={i === index}
                aria-label={`Show ${s.name}`}
                className={cn(
                  "group w-16 shrink-0 snap-center text-left transition-opacity sm:w-24 md:w-28",
                  i === index ? "opacity-100" : "opacity-50 hover:opacity-90",
                )}
              >
                <span
                  className={cn(
                    "relative block aspect-[4/5] w-full overflow-hidden border-2",
                    i === index ? "border-primary" : "border-border",
                  )}
                >
                  <Portrait scientist={s} sizes="112px" />
                </span>
                <span className="mt-1.5 block truncate text-xs font-semibold">
                  {s.name.split(" ").slice(-1)[0]}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next scientist"
            className="grid h-9 w-9 shrink-0 place-items-center sm:h-11 sm:w-11 border border-primary/40 text-primary transition-colors hover:bg-primary/10"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>
    </section>
  );
}
