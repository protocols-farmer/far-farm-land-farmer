//src/components/pages/guides/CreateSectionPage.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { usePost } from "@/lib/features/posts/postQueries";
import {
  useCreateSection,
  useGuideStep,
  type SectionFields,
} from "@/lib/features/guideSection/guideQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { canManagePostParts } from "@/lib/utils/postPermissions";
import GuideSectionForm from "./GuideSectionForm";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2 } from "lucide-react";

interface CreateSectionPageProps {
  postId: string;
  stepId: string;
}

export default function CreateSectionPage({
  postId,
  stepId,
}: CreateSectionPageProps) {
  const router = useRouter();
  const { data: me } = useMe();
  const { data: post, isLoading: isLoadingPost } = usePost(postId);
  const { data: step, isLoading: isLoadingStep } = useGuideStep(postId, stepId);
  const createSection = useCreateSection(postId);

  const nextPosition = (step?.sections.length ?? 0) + 1;

  const handleFormSubmit = async (fields: SectionFields) => {
    try {
      const result = await toast.promise(
        createSection.mutateAsync({ stepId, fields }),
        {
          loading: "Adding section...",
          success: "Section added.",
          error: (err) => getErrorMessage(err, "Couldn't add the section."),
        },
      );
      // The new section is the one that was not there before.
      const known = new Set(step?.sections.map((section) => section.id) ?? []);
      const added = result.step?.sections.find((section) => !known.has(section.id));
      router.push(
        `/posts/${postId}?activeStepId=${stepId}${added ? `&sectionId=${added.id}` : ""}`,
      );
    } catch {
      // toast.promise already showed the error.
    }
  };

  if (isLoadingPost || isLoadingStep) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="animate-pulse text-xs font-bold text-muted-foreground">
          Fetching step...
        </p>
      </div>
    );
  }

  if (!post || !step || !canManagePostParts(me, post)) {
    return (
      <Page width="narrow">
        <Alert variant="destructive" className="border">
          <AlertTitle className="font-bold">You can't add sections to this step.</AlertTitle>
          <AlertDescription>
            <Link href={`/posts/${postId}`} className="underline">
              Back to the guide
            </Link>
          </AlertDescription>
        </Alert>
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        title="Add section"
        description={<>Step: {step.title}</>}
        actions={
          <Button variant="outline" onClick={() => router.back()}>
            Return to guide
          </Button>
        }
      />

      <Card className="border bg-card">
        <CardHeader className="border-b pb-6">
          <CardTitle className="text-xl font-bold">
            Section details</CardTitle>
        </CardHeader>
        <CardContent className="pt-8">
          <GuideSectionForm
            mode="create"
            initialData={{ position: nextPosition }}
            onSubmit={handleFormSubmit}
            isSubmitting={createSection.isPending}
            onCancel={() => router.back()}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
