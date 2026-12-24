// src/components/layouts/pages/home/RulesNotice.tsx
// The community rules, as a paper notice (a scan of old paper) pinned over the hero.
import Link from "next/link";
import { Pushpin, type } from "./ArchiveDecor";

const rules = [
  {
    title: "Do the work yourself.",
    body: "We encourage you not to use AI. Get your hands dirty: use it as a tool, but don't rely on it fully.",
  },
  {
    title: "Respect the community.",
    body: "Be kind, constructive and open to feedback. We are here to learn and grow together.",
  },
];

export default function RulesNotice() {
  return (
    <section aria-labelledby="rules-title" className="relative w-full">
      <div className="parchment old-paper -rotate-[0.6deg] px-5 pb-6 pt-9 sm:px-6 md:px-10 md:pb-7 md:pt-10">
        <Pushpin className="left-1/2 top-3 -translate-x-1/2" />
        {/* Strips of old tape on the corners. */}
        <span aria-hidden className="absolute -left-4 -top-2 h-6 w-20 -rotate-[30deg] bg-primary/30 shadow-sm" />
        <span aria-hidden className="absolute -bottom-2 -right-4 h-6 w-20 -rotate-[30deg] bg-primary/30 shadow-sm" />

        <h2 id="rules-title" className={type.h2}>
          Notice
        </h2>
        <p className="mt-2 text-sm text-paper-muted">
          Two rules for everyone here. Please read them before you post.
        </p>

        <ol className="mt-5 space-y-5 border-t-2 border-double border-paper-foreground/40 pt-5">
          {rules.map((rule, i) => (
            <li key={rule.title} className="grid grid-cols-[2rem_1fr] gap-2">
              <span className="text-xl font-bold leading-none text-paper-destructive sm:text-2xl">{i + 1}.</span>
              <p className="text-sm leading-relaxed sm:text-base">
                <strong className="font-bold">{rule.title}</strong> {rule.body}
              </p>
            </li>
          ))}
        </ol>

        <p className="mt-6 border-t border-dashed border-paper-foreground/40 pt-4 text-sm text-paper-accent">
          Psst, saw a bug or vulnerability? Let us know.{" "}
          <Link
            href="/report-issue"
            className="whitespace-nowrap font-semibold underline underline-offset-4 hover:text-paper-destructive"
          >
            Report an issue
          </Link>
        </p>
      </div>
    </section>
  );
}
