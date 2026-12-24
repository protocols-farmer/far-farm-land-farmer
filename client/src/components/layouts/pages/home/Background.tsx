// src/components/layouts/pages/home/Background.tsx
import Image from "next/image";

/** Faded photo behind every page. Its old-print texture gives the page its grain. */
export default function Background() {
  return (
    <div className="fixed inset-0 z-[-1] overflow-hidden pointer-events-none select-none bg-background">
      <div className="absolute inset-0 opacity-[0.15] dark:opacity-[0.12] sepia-[0.4] contrast-[1.4] dark:contrast-[1.2]">
        <Image
          src="/images/background.webp"
          alt=""
          aria-hidden="true"
          fill
          priority
          sizes="100vw"
          className="object-cover object-center"
        />
      </div>
    </div>
  );
}
