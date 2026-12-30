// src/lib/features/learn/learnHomeworkQueries.ts
//
// TanStack Query hooks for Learn Homework (phase 4) inside classes.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_URL, apiRequest } from "@/lib/api/client";
import { learnClassKeys } from "./learnClassesQueries";
import type {
  LearnAiProvider,
  LearnClassHomeworkWorkspace,
  LearnHomeworkAiBatchResult,
  LearnHomeworkAiExtractResult,
  LearnHomeworkAiSuggestion,
  LearnHomeworkAnswer,
  LearnHomeworkApproveAllResult,
  LearnHomeworkDetail,
  LearnHomeworkQuestion,
  LearnHomeworkQuestionFile,
  LearnHomeworkQuestionInput,
  LearnHomeworkReferenceFile,
  LearnHomeworkSubmissionDetail,
  LearnHomeworkSummary,
} from "./learnTypes";

const id = (value: string) => encodeURIComponent(value);

export const learnHomeworkKeys = {
  list: (classId: string) => ["learn", "classes", "homeworks", classId] as const,
  workspace: (classId: string) => ["learn", "classes", "homeworks", classId, "workspace"] as const,
  detail: (classId: string, homeworkId: string) =>
    ["learn", "classes", "homeworks", classId, homeworkId] as const,
  submission: (classId: string, homeworkId: string, submissionId: string) =>
    ["learn", "classes", "homeworks", classId, homeworkId, "sub", submissionId] as const,
};

export const homeworkAnswerFileUrl = (
  classId: string,
  homeworkId: string,
  submissionId: string,
  questionId: string,
  fileId: string,
) =>
  `${API_URL}/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId)}/answers/${id(questionId)}/files/${id(fileId)}`;

export const homeworkQuestionFileUrl = (classId: string, homeworkId: string) =>
  `${API_URL}/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/question-file/file`;

export const homeworkReferenceFileUrl = (classId: string, homeworkId: string, fileId: string) =>
  `${API_URL}/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/reference-files/${id(fileId)}/file`;

export const useHomeworkWorkspace = (classId: string) =>
  useQuery({
    queryKey: learnHomeworkKeys.workspace(classId),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { workspace: LearnClassHomeworkWorkspace } }>(
        `/learn/classes/${id(classId)}/homeworks/workspace`,
        { signal },
      ),
  });

export const useHomeworkDetail = (classId: string, homeworkId: string) =>
  useQuery({
    queryKey: learnHomeworkKeys.detail(classId, homeworkId),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { homework: LearnHomeworkDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}`,
        { signal },
      ),
    retry: false,
  });

export const useCreateHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      ...input
    }: {
      classId: string;
      title: string;
      instructions?: string;
      dueAt?: string | null;
      closesAt?: string | null;
      timeLimitMinutes?: number | null;
      questions?: LearnHomeworkQuestionInput[];
    }) =>
      apiRequest<{ data: { homework: LearnHomeworkDetail } }>(
        `/learn/classes/${id(classId)}/homeworks`,
        { method: "POST", json: input },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.workspace(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
    },
  });
};

export const useUpdateHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      ...input
    }: {
      classId: string;
      homeworkId: string;
      title?: string;
      instructions?: string;
      dueAt?: string | null;
      closesAt?: string | null;
      timeLimitMinutes?: number | null;
      questions?: LearnHomeworkQuestionInput[];
    }) =>
      apiRequest<{ data: { homework: LearnHomeworkDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}`,
        { method: "PATCH", json: input },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const usePublishHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId }: { classId: string; homeworkId: string }) =>
      apiRequest<{ data: { homework: LearnHomeworkDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/publish`,
        { method: "POST" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.workspace(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
    },
  });
};

export const useDeleteHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId }: { classId: string; homeworkId: string }) =>
      apiRequest<{ data: { deleted: true } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.workspace(args.classId) });
      queryClient.removeQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.detail(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnClassKeys.list });
    },
  });
};

export const useUploadHomeworkQuestionFile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId, file }: { classId: string; homeworkId: string; file: File }) => {
      const formData = new FormData();
      formData.append("file", file, file.name);
      return apiRequest<{ data: { questionFile: LearnHomeworkQuestionFile } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/question-file`,
        { method: "POST", formData },
      );
    },
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useDeleteHomeworkQuestionFile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId }: { classId: string; homeworkId: string }) =>
      apiRequest<{ data: { deleted: true } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/question-file`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useStartHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId }: { classId: string; homeworkId: string }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/start`,
        { method: "POST" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useSaveHomeworkAnswer = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      questionId,
      selectedOptionIndices,
      answerText,
    }: {
      classId: string;
      homeworkId: string;
      questionId: string;
      selectedOptionIndices?: number[];
      answerText?: string;
    }) =>
      apiRequest<{ data: { answer: LearnHomeworkAnswer } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/answers/${id(questionId)}`,
        { method: "PUT", json: { selectedOptionIndices, answerText } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useUploadHomeworkAnswerFile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      questionId,
      file,
    }: {
      classId: string;
      homeworkId: string;
      questionId: string;
      file: File;
    }) => {
      const formData = new FormData();
      formData.append("file", file, file.name);
      return apiRequest<{ data: { answer: LearnHomeworkAnswer } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/answers/${id(questionId)}/file`,
        { method: "POST", formData },
      );
    },
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useDeleteHomeworkAnswerFile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      questionId,
      fileId,
    }: {
      classId: string;
      homeworkId: string;
      questionId: string;
      fileId: string;
    }) =>
      apiRequest<{ data: { answer: LearnHomeworkAnswer } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/answers/${id(questionId)}/files/${id(fileId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useSubmitHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId }: { classId: string; homeworkId: string }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submit`,
        { method: "POST" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useHomeworkSubmission = (
  classId: string,
  homeworkId: string,
  submissionId: string | null,
) =>
  useQuery({
    queryKey: learnHomeworkKeys.submission(classId, homeworkId, submissionId ?? ""),
    queryFn: ({ signal }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail; questions: LearnHomeworkQuestion[] } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId!)}`,
        { signal },
      ),
    enabled: submissionId !== null,
  });

export const useGradeHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      submissionId,
      grades,
      overallFeedback,
    }: {
      classId: string;
      homeworkId: string;
      submissionId: string;
      grades: { questionId: string; pointsAwarded: number; feedback: string }[];
      overallFeedback: string;
    }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId)}/grade`,
        { method: "POST", json: { grades, overallFeedback } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({
        queryKey: learnHomeworkKeys.submission(args.classId, args.homeworkId, args.submissionId),
      });
    },
  });
};

export const useReleaseHomeworkSubmission = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      submissionId,
      canAppeal,
    }: {
      classId: string;
      homeworkId: string;
      submissionId: string;
      canAppeal: boolean;
    }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId)}/release`,
        { method: "POST", json: { canAppeal } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({
        queryKey: learnHomeworkKeys.submission(args.classId, args.homeworkId, args.submissionId),
      });
    },
  });
};

export const useReleaseAllHomeworkGrades = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      canAppeal,
    }: {
      classId: string;
      homeworkId?: string;
      canAppeal: boolean;
    }) =>
      apiRequest<{ data: { releasedCount: number } }>(
        homeworkId
          ? `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/release-all`
          : `/learn/classes/${id(classId)}/homeworks/release-all`,
        { method: "POST", json: { canAppeal } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      if (args.homeworkId) {
        queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      }
    },
  });
};

export const useSetHomeworkAppealAccess = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      submissionId,
      canAppeal,
    }: {
      classId: string;
      homeworkId: string;
      submissionId: string;
      canAppeal: boolean;
    }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId)}/appeal-access`,
        { method: "PATCH", json: { canAppeal } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({
        queryKey: learnHomeworkKeys.submission(args.classId, args.homeworkId, args.submissionId),
      });
    },
  });
};

export const useSetAllHomeworkAppealAccess = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      canAppeal,
    }: {
      classId: string;
      homeworkId?: string;
      canAppeal: boolean;
    }) =>
      apiRequest<{ data: { updatedCount: number } }>(
        homeworkId
          ? `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/appeal-access`
          : `/learn/classes/${id(classId)}/homeworks/appeal-access`,
        { method: "PATCH", json: { canAppeal } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      if (args.homeworkId) {
        queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      }
    },
  });
};

export const useDecideHomeworkAppeal = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      submissionId,
      decision,
      teacherComment,
      allowReappeal,
    }: {
      classId: string;
      homeworkId: string;
      submissionId: string;
      decision: "approved" | "rejected";
      teacherComment?: string;
      allowReappeal?: boolean;
    }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId)}/appeal-decision`,
        { method: "POST", json: { decision, teacherComment: teacherComment ?? "", allowReappeal: allowReappeal ?? false } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({
        queryKey: learnHomeworkKeys.submission(args.classId, args.homeworkId, args.submissionId),
      });
    },
  });
};

export const useAppealHomework = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      message,
    }: {
      classId: string;
      homeworkId: string;
      message: string;
    }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/appeal`,
        { method: "POST", json: { message } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

// ================================================================ AI grading (phase 5)

export const useSaveHomeworkAnswerSheet = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      showModelAnswersAfterGrading,
      gradingNotes,
      rubrics,
    }: {
      classId: string;
      homeworkId: string;
      showModelAnswersAfterGrading?: boolean;
      gradingNotes?: string;
      rubrics?: { questionId: string; modelAnswer: string; gradingCriteria: string }[];
    }) =>
      apiRequest<{ data: { homework: LearnHomeworkDetail } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/answer-sheet`,
        {
          method: "PUT",
          json: { showModelAnswersAfterGrading, gradingNotes, rubrics },
        },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useUploadHomeworkReferenceFile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId, file }: { classId: string; homeworkId: string; file: File }) => {
      const formData = new FormData();
      formData.append("file", file, file.name);
      return apiRequest<{ data: { referenceFile: LearnHomeworkReferenceFile } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/reference-files`,
        { method: "POST", formData },
      );
    },
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useDeleteHomeworkReferenceFile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId, fileId }: { classId: string; homeworkId: string; fileId: string }) =>
      apiRequest<{ data: { deleted: true } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/reference-files/${id(fileId)}`,
        { method: "DELETE" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useExtractHomeworkQuestions = () =>
  useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      file,
      provider,
      model,
    }: {
      classId: string;
      homeworkId: string;
      file: File;
      provider?: LearnAiProvider;
      model?: string;
    }) => {
      const formData = new FormData();
      formData.append("file", file, file.name);
      if (provider) formData.append("provider", provider);
      if (model) formData.append("model", model);
      return apiRequest<{ data: { extracted: LearnHomeworkAiExtractResult } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/ai/extract-questions`,
        { method: "POST", formData },
      );
    },
  });

export const useSuggestHomeworkAnswerSheet = () =>
  useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      provider,
      model,
    }: {
      classId: string;
      homeworkId: string;
      provider?: LearnAiProvider;
      model?: string;
    }) =>
      apiRequest<{ data: { suggestion: LearnHomeworkAiSuggestion } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/ai/suggest-answer-sheet`,
        { method: "POST", json: { provider, model } },
      ),
  });

export const useAiGradeSubmission = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      submissionId,
      provider,
      model,
    }: {
      classId: string;
      homeworkId: string;
      submissionId: string;
      provider?: LearnAiProvider;
      model?: string;
    }) =>
      apiRequest<{ data: { submission: LearnHomeworkSubmissionDetail; questions: LearnHomeworkQuestion[] } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/submissions/${id(submissionId)}/ai-grade`,
        { method: "POST", json: { provider, model } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
      queryClient.invalidateQueries({
        queryKey: learnHomeworkKeys.submission(args.classId, args.homeworkId, args.submissionId),
      });
    },
  });
};

export const useAiGradeAllSubmissions = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      classId,
      homeworkId,
      provider,
      model,
      onlyWithoutDraft,
    }: {
      classId: string;
      homeworkId: string;
      provider?: LearnAiProvider;
      model?: string;
      onlyWithoutDraft?: boolean;
    }) =>
      apiRequest<{ data: { batch: LearnHomeworkAiBatchResult } }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/ai/grade-all`,
        { method: "POST", json: { provider, model, onlyWithoutDraft } },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};

export const useApproveAllAiDrafts = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ classId, homeworkId }: { classId: string; homeworkId: string }) =>
      apiRequest<{ data: LearnHomeworkApproveAllResult }>(
        `/learn/classes/${id(classId)}/homeworks/${id(homeworkId)}/ai/approve-all`,
        { method: "POST" },
      ),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.list(args.classId) });
      queryClient.invalidateQueries({ queryKey: learnHomeworkKeys.detail(args.classId, args.homeworkId) });
    },
  });
};
