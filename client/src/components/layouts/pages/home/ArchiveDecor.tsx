// src/components/layouts/pages/home/ArchiveDecor.tsx
// Small building blocks for the home page's vintage look: section headings,
// faded map and formula backdrops, stamps, pins and sketch-style images.
import { useId } from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";

/* ----------------------------------------------------------------------------
 * Headings
 * ------------------------------------------------------------------------- */

/**
 * One type scale for the whole home page, so nothing below the hero is
 * larger than the "Far Farm Land" title (h1, ~64px on desktop).
 */
export const type = {
  /** Section titles: "The Lobby of Minds", "Top 5 of the Week", "Notice". Each step down on smaller screens. */
  h2: "text-2xl font-bold leading-tight sm:text-3xl md:text-4xl",
  /** Titles inside a section: a scientist's name, a Top 5 card. */
  h3: "text-xl font-bold leading-snug sm:text-2xl lg:text-3xl",
  /** Lead line under a title: the key discovery, a quote. */
  lead: "text-base leading-snug sm:text-lg lg:text-xl",
} as const;

/** Section title, left-aligned, in the app font. */
export function SectionHeading({
  title,
  className,
  id,
}: {
  title: string;
  className?: string;
  id?: string;
}) {
  return (
    <h2
      id={id}
      className={cn(type.h2, "text-foreground", className)}
    >
      {title}
    </h2>
  );
}

/* ----------------------------------------------------------------------------
 * Faded backgrounds
 * ------------------------------------------------------------------------- */

/** A faded old chart: graticule, coastlines and a compass rose. */
export function MapBackdrop({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 1200 600"
      preserveAspectRatio="xMidYMid slice"
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full text-primary opacity-[0.09]",
        className,
      )}
      fill="none"
      stroke="currentColor"
    >
      {/* Graticule: curved meridians and parallels. */}
      <g strokeWidth="0.8">
        {Array.from({ length: 13 }, (_, i) => {
          const x = i * 100;
          return <path key={`m${i}`} d={`M${x} 0 Q ${600 + (x - 600) * 1.25} 300 ${x} 600`} />;
        })}
        {Array.from({ length: 7 }, (_, i) => {
          const y = i * 100;
          return <path key={`p${i}`} d={`M0 ${y} Q 600 ${y + (y - 300) * 0.15} 1200 ${y}`} />;
        })}
      </g>
      {/* Coastlines. */}
      <g strokeWidth="1.6">
        <path d="M80 140 C 140 90, 220 120, 260 100 S 360 150, 330 210 S 250 260, 290 320 S 220 420, 150 400 S 60 330, 90 260 S 40 180, 80 140 Z" />
        <path d="M700 80 C 780 60, 860 110, 930 90 S 1060 140, 1040 220 S 980 260, 1010 330 S 900 380, 860 340 S 760 300, 720 240 S 650 120, 700 80 Z" />
        <path d="M520 420 C 560 400, 620 430, 640 470 S 600 540, 560 530 S 490 470, 520 420 Z" />
      </g>
      <g strokeWidth="0.6" strokeDasharray="4 6">
        <path d="M330 210 C 450 260, 560 230, 720 240" />
        <path d="M290 320 C 380 400, 470 440, 520 450" />
      </g>
      {/* Compass rose. */}
      <g transform="translate(1060 470)" strokeWidth="1">
        <circle r="70" />
        <circle r="58" strokeDasharray="2 4" />
        <path d="M0 -90 L12 0 L0 90 L-12 0 Z M-90 0 L0 12 L90 0 L0 -12 Z" fill="currentColor" fillOpacity="0.4" />
        <path d="M-45 -45 L6 -6 M45 -45 L-6 -6 M45 45 L-6 6 M-45 45 L6 6" />
      </g>
    </svg>
  );
}

/** Formulas drawn faintly over the lobby: x, y, rotation, text (with optional superscript). */
const FORMULAS: { x: number; y: number; r: number; size: number; text: string; sup?: string; after?: string }[] = [
  // Tied to the scientists in the lobby.
  { x: 60, y: 120, r: -4, size: 30, text: "F = G m₁m₂ / r²" }, // Newton
  { x: 820, y: 90, r: 3, size: 26, text: "9 : 3 : 3 : 1" }, // Mendel
  { x: 900, y: 300, r: -2, size: 28, text: "N(t) = N₀ e", sup: "−λt" }, // Curie
  { x: 40, y: 560, r: 2, size: 24, text: "C₆H₁₂O₆ → 2 C₂H₅OH + 2 CO₂" }, // Pasteur
  { x: 760, y: 720, r: -3, size: 26, text: "B₁ = −½,  B₂ = ⅙,  B₄ = −1⁄30" }, // Lovelace
  { x: 420, y: 60, r: 1, size: 24, text: "dN/dt = rN (1 − N/K)" }, // Darwin
  { x: 980, y: 520, r: 4, size: 30, text: "ε = −dΦ/dt" }, // Faraday
  { x: 300, y: 760, r: -2, size: 28, text: "nλ = 2d sin θ" }, // Franklin
  // Famous ones.
  { x: 110, y: 330, r: -6, size: 40, text: "E = mc²" },
  { x: 560, y: 470, r: 2, size: 34, text: "e", sup: "iπ", after: " + 1 = 0" },
  { x: 1040, y: 150, r: 6, size: 30, text: "F = ma" },
  { x: 640, y: 210, r: -3, size: 24, text: "∇ · E = ρ / ε₀" },
  { x: 230, y: 450, r: 3, size: 26, text: "a² + b² = c²" },
  { x: 540, y: 640, r: 1, size: 24, text: "iħ ∂ψ/∂t = Ĥψ" },
  { x: 980, y: 420, r: -4, size: 22, text: "PV = nRT" },
  { x: 40, y: 700, r: -2, size: 22, text: "∫ f′(x) dx = f(b) − f(a)" },
];

/**
 * The lobby's faint background: rays and rings like an engraved plate, with
 * well-known formulas written over them.
 */
export function FormulaBackdrop({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 1200 800"
      preserveAspectRatio="xMidYMid slice"
      className={cn("pointer-events-none absolute inset-0 h-full w-full text-primary", className)}
      fill="none"
      stroke="currentColor"
    >
      <g strokeWidth="0.7" opacity="0.06">
        {Array.from({ length: 72 }, (_, i) => {
          const a = (i / 72) * Math.PI * 2;
          return (
            <line
              key={i}
              x1="360"
              y1="400"
              x2={(360 + Math.cos(a) * 1100).toFixed(1)}
              y2={(400 + Math.sin(a) * 1100).toFixed(1)}
            />
          );
        })}
      </g>
      <g strokeWidth="1" opacity="0.08">
        {[110, 200, 290, 380, 470].map((r) => (
          <circle key={r} cx="360" cy="400" r={r} />
        ))}
      </g>
      <g fill="currentColor" stroke="none" opacity="0.1" fontFamily="Georgia, 'Times New Roman', serif" fontStyle="italic">
        {FORMULAS.map((f) => (
          <text key={f.text + f.x} x={f.x} y={f.y} fontSize={f.size} transform={`rotate(${f.r} ${f.x} ${f.y})`}>
            {f.text}
            {f.sup && (
              <tspan dy={-f.size * 0.4} fontSize={f.size * 0.65}>
                {f.sup}
              </tspan>
            )}
            {f.after && (
              <tspan dy={f.size * 0.4}>{f.after}</tspan>
            )}
          </text>
        ))}
      </g>
    </svg>
  );
}

/* ----------------------------------------------------------------------------
 * Ink marks
 * ------------------------------------------------------------------------- */

export function Stamp({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn("archive-stamp -rotate-6", className)}>{children}</span>;
}

/** Brass pushpin pinning a sheet to the board. */
export function Pushpin({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute z-10 block h-5 w-5 rounded-full shadow-md",
        "bg-[radial-gradient(circle_at_35%_30%,var(--paper),var(--primary)_50%)]",
        className,
      )}
      // The site forces square corners; a pin has to be round.
      style={{ borderRadius: "9999px" }}
    />
  );
}

/* ----------------------------------------------------------------------------
 * Images
 * ------------------------------------------------------------------------- */

/**
 * An image drawn onto parchment so it reads like an ink sketch. With no `src`
 * it shows a hand-drawn landscape plate instead.
 */
export function SketchPlate({
  src,
  alt,
  caption,
  sizes,
  className,
}: {
  src?: string;
  alt: string;
  caption?: string;
  sizes: string;
  className?: string;
}) {
  return (
    <figure className={cn("space-y-1.5", className)}>
      <div className="relative aspect-[16/10] w-full overflow-hidden border border-paper-foreground/40 p-1.5">
        <div className="relative h-full w-full overflow-hidden border border-paper-foreground/25">
          {src ? (
            <Image src={src} alt={alt} fill sizes={sizes} className="sketch-image object-cover" />
          ) : (
            <LandscapeSketch label={alt} />
          )}
        </div>
      </div>
      {caption && (
        <figcaption className="text-xs text-paper-muted">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}

/** Pen-and-ink landscape used when a post has no image. */
function LandscapeSketch({ label }: { label: string }) {
  const hatchId = `hatch-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 320 200"
      preserveAspectRatio="xMidYMid slice"
      className="h-full w-full text-paper-foreground"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <defs>
        <pattern id={hatchId} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <line x1="0" y1="0" x2="0" y2="5" strokeWidth="0.7" />
        </pattern>
      </defs>
      {/* Sun and rays. */}
      <circle cx="240" cy="62" r="18" strokeWidth="1.2" />
      {Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2;
        return (
          <line
            key={i}
            x1={(240 + Math.cos(a) * 24).toFixed(1)}
            y1={(62 + Math.sin(a) * 24).toFixed(1)}
            x2={(240 + Math.cos(a) * 32).toFixed(1)}
            y2={(62 + Math.sin(a) * 32).toFixed(1)}
            strokeWidth="0.8"
          />
        );
      })}
      {/* Hills. */}
      <path d="M0 130 C 50 95, 90 100, 130 120 S 220 90, 320 118 L320 200 L0 200 Z" fill={`url(#${hatchId})`} strokeWidth="1.3" />
      <path d="M0 150 C 60 135, 120 150, 180 145 S 280 135, 320 150" strokeWidth="1.1" />
      {/* Furrows. */}
      {Array.from({ length: 9 }, (_, i) => (
        <path key={i} d={`M${160 + i * 4} 200 Q ${150 + i * 18} 170 ${130 + i * 24} 152`} strokeWidth="0.7" />
      ))}
      {/* A tree. */}
      <path d="M60 140 L60 112" strokeWidth="1.6" />
      <path d="M60 116 C 38 112, 40 88, 56 86 C 54 72, 76 70, 78 84 C 94 86, 90 112, 62 112" strokeWidth="1.2" />
      {/* Birds. */}
      <path d="M150 50 q 6 -6 12 0 q 6 -6 12 0 M180 36 q 4 -4 8 0 q 4 -4 8 0" strokeWidth="1" />
    </svg>
  );
}

/**
 * Engraved bust used until a real portrait is added. Initials sit on the
 * plinth so each placeholder is still recognisable.
 */
export function PortraitPlaceholder({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const hatchId = `bust-hatch-${uid}`;
  const bgId = `bust-bg-${uid}`;

  return (
    <svg
      role="img"
      aria-label={`Portrait placeholder for ${name}`}
      viewBox="0 0 200 250"
      preserveAspectRatio="xMidYMid slice"
      className={cn("h-full w-full", className)}
    >
      <defs>
        <pattern id={hatchId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="4" style={{ stroke: "var(--paper-foreground)" }} strokeWidth="0.9" />
        </pattern>
        <radialGradient id={bgId} cx="50%" cy="35%" r="75%">
          <stop offset="0%" style={{ stopColor: "var(--paper)" }} />
          <stop offset="100%" style={{ stopColor: "color-mix(in oklch, var(--primary) 55%, var(--paper))" }} />
        </radialGradient>
      </defs>
      <rect width="200" height="250" fill={`url(#${bgId})`} />
      {/* Head and shoulders. */}
      <g style={{ stroke: "var(--paper-foreground)" }} strokeWidth="1.6" fill={`url(#${hatchId})`}>
        <ellipse cx="100" cy="92" rx="34" ry="42" />
        <path d="M86 130 L84 148 C 50 156, 30 176, 26 214 L174 214 C 170 176, 150 156, 116 148 L114 130" />
      </g>
      {/* Plinth. */}
      <rect x="40" y="214" width="120" height="26" style={{ fill: "var(--paper)", stroke: "var(--paper-foreground)" }} strokeWidth="1.4" />
      <text
        x="100"
        y="232"
        textAnchor="middle"
        fontSize="15"
        fontWeight="700"
        letterSpacing="3"
        style={{ fill: "var(--paper-foreground)" }}
      >
        {initials}
      </text>
    </svg>
  );
}
