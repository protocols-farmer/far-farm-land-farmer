//src/components/pages/guides/GuideNavigation.tsx
"use client";

import React, { useMemo } from "react";
import { ArrowRight, Home } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GuideStepOutline } from "@/lib/features/guideSection/guideQueries";

interface GuideNavigationProps {
  steps: GuideStepOutline[];
  activeStepId: string;
  onNavigate: (id: string) => void;
}

export default function GuideNavigation({
  steps,
  activeStepId,
  onNavigate,
}: GuideNavigationProps) {
  const currentIndex = useMemo(
    () => steps.findIndex((s) => s.id === activeStepId),
    [steps, activeStepId],
  );

  const hasSteps = steps.length > 0;
  const nextStep = steps[currentIndex + 1];
  const prevStep = steps[currentIndex - 1];

  const isOverview = activeStepId === "overview";
  const isLastStep = currentIndex === steps.length - 1;

  // Primary action: Advance or Return
  const handlePrimaryAction = () => {
    if (isOverview) {
      const firstStep = steps[0];
      if (firstStep) onNavigate(firstStep.id);
    } else if (nextStep) {
      onNavigate(nextStep.id);
    } else {
      onNavigate("overview");
    }
  };

  return (
    <div className="animate-in fade-in slide-in-from-bottom-3 duration-500">
      <div className="border bg-card p-6 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        {/* Status Info */}
        <div className="flex items-center gap-4">

          <div className="space-y-1">
            <h3 className="text-sm font-bold text-foreground">
              {isOverview
                ? "Introduction complete"
                : isLastStep
                  ? "Final step reached"
                  : `Step ${currentIndex + 1} finalized`}
            </h3>
            <p className="text-xs text-muted-foreground font-medium leading-tight">
              {isOverview
                ? hasSteps
                  ? "Ready to start."
                  : "No additional steps available."
                : isLastStep
                  ? "You have reached the end of this guide."
                  : "On to the next section."}
            </p>
          </div>
        </div>

        {/* Unified Action Group */}
        <div className="flex flex-wrap items-center justify-center md:justify-end gap-3">
          {/* Secondary: Previous Step */}
          {!isOverview && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigate(prevStep?.id || "overview")}
              className="font-bold text-xs border h-10 px-5"
            >
              
              Previous
            </Button>
          )}

          {/* Secondary: Jump to Discussions (Only on last step) */}
          {isLastStep && !isOverview && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                document
                  .getElementById("discussions")
                  ?.scrollIntoView({ behavior: "smooth" })
              }
              className="font-bold text-xs border h-10 px-5"
            >
              
              Join discussion
            </Button>
          )}

          {/* Primary Action: Start / Next / Home */}
          {(hasSteps || !isOverview) && (
            <Button
              size="sm"
              onClick={handlePrimaryAction}
              className="font-bold text-xs border h-10 px-6"
            >
              {isOverview ? (
                "Begin First Step"
              ) : isLastStep ? (
                <>
                  <Home className="mr-2 h-4 w-4" />
                  Back to overview
  </>
              ) : (
                "Next Step"
              )}
              {!isLastStep && (
                <ArrowRight className="ml-2 h-4 w-4 transition-transform" />
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
