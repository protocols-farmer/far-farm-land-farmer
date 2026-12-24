//src/components/pages/chat/PollWidget.tsx
"use client";

import React from "react";
import { Vote, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";

import { usePoll, useVotePoll } from "@/lib/features/chat/chatQueries";

interface PollWidgetProps {
  pollId: string;
}

export default function PollWidget({ pollId }: PollWidgetProps) {
  const { data: response, isLoading, isError } = usePoll(pollId);
  const { mutateAsync: votePoll, isPending: isVoting } = useVotePoll();

  const pollData = response?.data;
  const hasVoted = pollData?.hasVoted;
  const totalVotes = pollData?.totalVotes || 0;

  const handleVote = async (optionIndex: number) => {
    if (hasVoted || isVoting) return;

    try {
      await votePoll({ pollId, optionIndex });
      toast.success("Vote recorded successfully.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to submit vote."));
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center p-4 border border-dashed border-primary/30 w-full min-w-0 sm:min-w-[320px] bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-primary mb-2" />
        <span className="text-xs font-bold text-muted-foreground">
          Loading poll...</span>
      </div>
    );
  }

  if (isError || !pollData) {
    return (
      <div className="flex flex-col items-center justify-center p-4 border border-dashed border-destructive/30 w-full min-w-0 sm:min-w-[320px] bg-destructive/5 text-destructive">
        <span className="text-xs font-bold">Failed to load poll data.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 w-full min-w-0 sm:min-w-[320px] bg-background p-3 border border-dashed shadow-sm">
      {/* Header */}
      <div className="flex items-center gap-2 text-primary border-b border-dashed pb-2">
        <span className="font-bold text-xs">
          Active poll</span>
      </div>

      {/* Question */}
      <div className="font-bold text-sm text-foreground">
        {pollData.question}
      </div>

      {/* Options */}
      <div className="space-y-2 relative">
        {pollData.options.map((opt: any) => {
          const percentage =
            totalVotes === 0 ? 0 : Math.round((opt.votes / totalVotes) * 100);

          const isMyChoice = pollData.userVoteIndex?.toString() === opt.id;

          return (
            <Button
              key={opt.id}
              variant="outline"
              onClick={() => handleVote(parseInt(opt.id))}
              disabled={hasVoted || isVoting}
              className={cn(
                "w-full justify-between gap-3 whitespace-normal border text-xs h-auto py-3 relative overflow-hidden group transition-all",
                hasVoted
                  ? "disabled:opacity-100 bg-muted/20"
                  : "hover:bg-primary/10 hover:border-primary hover:text-primary",
                isMyChoice ? "border-primary bg-primary/5" : "",
              )}
            >
              {/* Progress Bar Background */}
              {hasVoted && (
                <div
                  className="absolute left-0 top-0 bottom-0 bg-primary/20 transition-all duration-1000 ease-out"
                  style={{ width: `${percentage}%` }}
                />
              )}

              {/* Long options wrap instead of running under the percentage. */}
              <span className="relative z-10 min-w-0 flex-1 break-words text-left">
                {opt.text}
              </span>

              <span className="relative z-10 font-bold text-muted-foreground shrink-0 flex items-center">
                {hasVoted ? (
                  <>
                    <span className="mr-2 text-xs opacity-70">
                      ({opt.votes})
                    </span>
                    <span className="text-primary w-8 text-right">
                      {percentage}%
                    </span>
                  </>
                ) : (
                  "--%"
                )}
              </span>
            </Button>
          );
        })}

        {/* Overlay stamp if voted */}
        {hasVoted && (
          <div className="absolute right-2 -bottom-2 rotate-12 pointer-events-none opacity-80">
            <span className="border border-primary text-primary font-bold text-xs px-2 py-0.5 bg-background flex items-center gap-1 shadow-sm">
               Voted
            </span>
          </div>
        )}
      </div>

      {/* Footer Meta */}
      <div className="text-xs font-bold text-muted-foreground text-right border-t border-dashed pt-2 mt-1">
        {totalVotes} {totalVotes === 1 ? "Vote" : "Votes"}
      </div>
    </div>
  );
}
