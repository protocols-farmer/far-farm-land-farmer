//src/components/pages/guides/EditSectionPage.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React, { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { usePost } from "@/lib/features/posts/postQueries";
import {
  useGuideStep,
  useUpdateSection,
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

interface EditSectionPageProps {
  postId: string;
  stepId: string;
  sectionId: string;
}

export default function EditSectionPage({
  postId,
  stepId,
  sectionId,
}: EditSectionPageProps) {
  const router = useRouter();
  const { data: me } = useMe();
  const { data: post, isLoading: isLoadingPost } = usePost(postId);
  const { data: step, isLoading: isLoadingStep } = useGuideStep(postId, stepId);
  const updateSection = useUpdateSection(postId);

  const sectionData = useMemo(
    () => step?.sections.find((section) => section.id === sectionId),
    [step, sectionId],
  );

  const handleFormSubmit = async (fields: SectionFields) => {
    try {
      await toast.promise(
        updateSection.mutateAsync({ stepId, sectionId, fields }),
        {
          loading: "Saving section...",
          success: "Section saved.",
          error: (err) => getErrorMessage(err, "Couldn't save the section."),
        },
      );
      // Back to this step, scrolled to this section.
      router.push(
        `/posts/${postId}?activeStepId=${stepId}&sectionId=${sectionId}`,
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
          Fetching section...
        </p>
      </div>
    );
  }

  if (!post || !sectionData || !canManagePostParts(me, post)) {
    return (
      <Page width="narrow">
        <Alert variant="destructive" className="border">
          <AlertTitle className="font-bold">This section can't be edited.</AlertTitle>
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
        title="Edit section"
        description={<>Guide: {post.title}</>}
        actions={
          <Button variant="outline" onClick={() => router.back()}>
            Discard changes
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
            mode="edit"
            initialData={sectionData}
            onSubmit={handleFormSubmit}
            isSubmitting={updateSection.isPending}
            onCancel={() => router.back()}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
