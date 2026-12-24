//src/components/pages/opportunities/AllOpportunities.tsx
"use client";

import Link from "next/link";
import toast from "react-hot-toast";
import OpportunityFilterPage from "./OpportunityFilterPage";
import { useMe } from "@/lib/features/auth/authQueries";
import { useAuthAction } from "@/hooks/useAuthAction";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";

export default function AllOpportunitiesPage() {
  const router = useRouter();
  const { data: me } = useMe();
  const handleAuthAction = useAuthAction();

  // Any member can post (theirs are reviewed first); guests are asked to log in and
  // unverified members to verify their email.
  const handleCreateClick = (event: React.MouseEvent) => {
    event.preventDefault();
    handleAuthAction(() => {
      if (me && !me.emailVerified) {
        toast.error("Please verify your email to post opportunities.", { id: "verify-gate" });
        return;
      }
      router.push("/opportunities/create");
    }, "post an opportunity");
  };

  return (
    <OpportunityFilterPage
      title="Opportunities"
      subtitle="Jobs, internships, seasonal work and gigs on farms and in agritech."
      searchPlaceholder="Search by title, company, place or skill..."
      actions={
        <Button asChild>
          <Link href="/opportunities/create" onClick={handleCreateClick}>
            Post an opportunity
          </Link>
        </Button>
      }
    />
  );
}
