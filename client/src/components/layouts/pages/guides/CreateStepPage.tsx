//src/components/pages/guides/CreateStepPage.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { usePost } from "@/lib/features/posts/postQueries";
import { useCreateStep, useGuideOutline } from "@/lib/features/guideSection/guideQueries";
import type { CreateGuideStepValues } from "@/lib/features/guideSection/guideSchema";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import { canManagePostParts } from "@/lib/utils/postPermissions";
import GuideStepForm from "./GuideStepForm";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2 } from "lucide-react";

interface CreateStepPageProps {
  postId: string;
}

export default function CreateStepPage({ postId }: CreateStepPageProps) {
  const router = useRouter();
  const { data: me } = useMe();
  const { data: post, isLoading: isLoadingPost } = usePost(postId);
  const { data: steps, isLoading: isLoadingSteps } = useGuideOutline(postId);
  const createStep = useCreateStep(postId);

  const totalSteps = steps?.length ?? 0;

  const handleFormSubmit = async (data: CreateGuideStepValues) => {
    try {
      const result = await toast.promise(
        createStep.mutateAsync({
          title: data.title,
          description: data.description,
          position: data.position,
        }),
        {
          loading: "Adding step...",
          success: "Step added.",
          error: (err) => getErrorMessage(err, "Couldn't add the step."),
        },
      );
      // Back to the guide, with the new step open.
      router.push(`/posts/${postId}?activeStepId=${result.step?.id ?? ""}`);
    } catch {
      // toast.promise already showed the error.
    }
  };

  if (isLoadingPost || isLoadingSteps) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="animate-pulse text-xs font-bold text-muted-foreground">
          Loading the guide...
        </p>
      </div>
    );
  }

  if (!post || post.category !== "GUIDE" || !canManagePostParts(me, post)) {
    return (
      <Page width="narrow">
        <Alert variant="destructive" className="border">
          <AlertTitle className="font-bold">You can't add steps to this guide.</AlertTitle>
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
        title="Add a step"
        description={<>Guide: {post.title}</>}
        actions={
          <Button variant="outline" onClick={() => router.back()}>
            Return to guide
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
            mode="create"
            initialData={{ position: totalSteps + 1 }}
            onSubmit={handleFormSubmit}
            isSubmitting={createStep.isPending}
            onCancel={() => router.back()}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
