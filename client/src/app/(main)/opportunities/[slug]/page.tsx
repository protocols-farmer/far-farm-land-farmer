// src/app/(main)/opportunities/[slug]/page.tsx
import type { Metadata } from "next";
import OpportunityDetailsPage from "@/components/layouts/pages/opportunities/OpportunityDetails";
import { API_URL } from "@/lib/api/client";
import type { Opportunity } from "@/lib/features/opportunities/opportunityQueries";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  try {
    const response = await fetch(`${API_URL}/opportunities/${encodeURIComponent(slug)}`, {
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      return {
        title: "Opportunity",
        description: "Explore jobs, contracts, and community opportunities on Far Farm Land.",
      };
    }
    const { opportunity } = (await response.json()) as { opportunity: Opportunity };
    const title = `${opportunity.title} at ${opportunity.companyName}`;
    const description =
      opportunity.summary?.trim().slice(0, 160) ||
      `${opportunity.title} at ${opportunity.companyName} (${opportunity.location}) on Far Farm Land.`;
    return {
      title,
      description,
      openGraph: {
        title,
        description,
        images: opportunity.companyLogoUrl ? [{ url: opportunity.companyLogoUrl }] : [],
      },
    };
  } catch {
    return {
      title: "Opportunity",
      description: "Explore jobs, contracts, and community opportunities on Far Farm Land.",
    };
  }
}

export default async function OpportunityPage({ params }: Props) {
  const { slug } = await params;

  return <OpportunityDetailsPage opportunityId={slug} />;
}
