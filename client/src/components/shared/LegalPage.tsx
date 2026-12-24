// src/components/shared/LegalPage.tsx
// Same layout for privacy, terms, acceptable use and security.
import Link from "next/link";
import { Page, PageHeader } from "@/components/shared/Page";

export type LegalSection = {
  title: string;
  /** One or more paragraphs. */
  body: string | string[];
  /** Optional bullet points after the paragraphs. */
  points?: string[];
};

export default function LegalPage({
  title,
  description,
  sections,
  lastUpdated,
}: {
  title: string;
  description: string;
  sections: LegalSection[];
  /** e.g. "December 17, 2026". */
  lastUpdated?: string;
}) {
  return (
    <Page width="narrow">
      <PageHeader
        title={title}
        description={description}
        eyebrow={lastUpdated ? `Last updated ${lastUpdated}` : undefined}
      />

      {sections.length > 3 && (
        <nav aria-label="On this page" className="border bg-muted/20 p-4">
          <p className="mb-2 text-xs font-bold text-muted-foreground">On this page</p>
          <ol className="grid list-inside list-decimal gap-1 text-sm sm:grid-cols-2">
            {sections.map((section, index) => (
              <li key={section.title}>
                <Link href={`#section-${index + 1}`} className="text-muted-foreground hover:text-primary">
                  {section.title}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
      )}

      <div className="divide-y border-t">
        {sections.map((section, index) => (
          <section key={section.title} id={`section-${index + 1}`} className="scroll-mt-24 space-y-3 py-6">
            <h2 className="text-lg font-semibold text-foreground">
              {sections.length > 3 ? `${index + 1}. ` : ""}
              {section.title}
            </h2>
            {(Array.isArray(section.body) ? section.body : [section.body]).map((paragraph) => (
              <p key={paragraph} className="leading-relaxed text-muted-foreground">
                {paragraph}
              </p>
            ))}
            {section.points && section.points.length > 0 && (
              <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
                {section.points.map((point) => (
                  <li key={point} className="leading-relaxed">
                    {point}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </Page>
  );
}
