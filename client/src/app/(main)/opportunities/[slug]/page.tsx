// src/app/opportunities/[id]/page.tsx
import OpportunityDetailsPage from "@/components/layouts/pages/opportunities/OpportunityDetails";

export const metadata = {
  title: "Opportunity details",
};

export default async function OpportunityPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  return <OpportunityDetailsPage opportunityId={slug} />;
}
