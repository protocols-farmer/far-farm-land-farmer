// src/components/layouts/pages/about/About.tsx
import Image from "next/image";
import { Page, PageHeader, SectionTitle } from "@/components/shared/Page";

export default function About() {
  return (
    <Page width="narrow">
      <PageHeader
        title="About Far Farm Land"
        description="A place to share your ideas, project journeys, blogs, resources, articles and more."
      />

      <section className="space-y-4 border-t pt-8">
        <SectionTitle>Who made it</SectionTitle>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          <Image
            src="/images/creator.png"
            alt="Protocols Farmer"
            width={128}
            height={128}
            className="h-32 w-32 shrink-0 border object-cover"
          />
          <div className="space-y-2">
            <p className="text-lg font-semibold text-foreground">Protocols Farmer</p>
            <p className="text-sm text-muted-foreground">
              Real name: Hwapyong Maniragaba Edouard
            </p>
            <p className="leading-relaxed text-muted-foreground">
              I am a software developer and I love farming. I built this
              platform for people to share their work openly with the world and
              grow together as a community.
            </p>
          </div>
        </div>
      </section>

      <figure className="space-y-2 border-t pt-8">
        <blockquote className="text-lg text-foreground">
          &ldquo;Perfection is achieved, not when there is nothing more to add,
          but when there is nothing left to take away.&rdquo;
        </blockquote>
        <figcaption className="text-sm text-muted-foreground">
          Antoine de Saint-Exupéry
        </figcaption>
      </figure>
    </Page>
  );
}
