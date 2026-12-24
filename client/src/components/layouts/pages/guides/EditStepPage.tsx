//src/components/pages/guides/EditStepPage.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { usePost } from "@/lib/features/posts/postQueries";
import { useGuideStep, useUpdateStep } from "@/lib/features/guideSection/guideQueries";
import type { CreateGuideStepValues } from "@/lib/features/guideSection/guideSchema";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { canManagePostParts } from "@/lib/utils/postPermissions";
import GuideStepForm from "./GuideStepForm";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2 } from "lucide-react";

interface EditStepPageProps {
  postId: string;
  stepId: string;
}

export default function EditStepPage({ postId, stepId }: EditStepPageProps) {
  const router = useRouter();
  const { data: me } = useMe();
  const { data: post, isLoading: isLoadingPost } = usePost(postId);
  const { data: step, isLoading: isLoadingStep } = useGuideStep(postId, stepId);
  const updateStep = useUpdateStep(postId);

  const handleFormSubmit = async (data: CreateGuideStepValues) => {
    try {
      await toast.promise(
        updateStep.mutateAsync({
          stepId,
          fields: {
            title: data.title,
            description: data.description,
            position: data.position,
          },
        }),
        {
          loading: "Saving step...",
          success: "Step saved.",
          error: (err) => getErrorMessage(err, "Couldn't save the step."),
        },
      );
      // Back to the guide, on the edited step.
      router.push(`/posts/${postId}?activeStepId=${stepId}`);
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
          <AlertTitle className="font-bold">This step can't be edited.</AlertTitle>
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
        title="Edit step"
        description={<>Step: {step.title}</>}
        actions={
          <Button variant="outline" onClick={() => router.back()}>
            Discard changes
          </Button>
        }
      />

      <Card className="border bg-card">
        <CardHeader className="border-b pb-6">
          <CardTitle className="text-xl font-bold">
            Step details
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-8">
          <GuideStepForm
            mode="edit"
            initialData={step}
            onSubmit={handleFormSubmit}
            isSubmitting={updateStep.isPending}
            onCancel={() => router.back()}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
