// src/components/layouts/pages/learn/LearnSettings.tsx
//
// /learn/settings: Learn's own settings. Learn's AI runs on each member's own key:
// they save Gemini, Claude, and/or OpenAI keys (checked live with each provider,
// syncing the account's real models into Postgres, stored encrypted, only last 4 chars
// shown), pick their default AI and models, and configure Audio (Browser Free, Gemini,
// or OpenAI TTS/STT).
"use client";

import { useState } from "react";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { ExternalLink, Loader2, Trash2 } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import {
  useAiSettings,
  useRefreshAiKeyModels,
  useRemoveAiKey,
  useSaveAiKey,
  useUpdateAiSettings,
} from "@/lib/features/learn/learnAiQueries";
import {
  LEARN_AI_KEY_LINKS,
  LEARN_AI_KEY_MAX_LENGTH,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_AUDIO_ENGINE_LABELS,
  type LearnAiProvider,
  type LearnAiSettings,
  type LearnAudioEngine,
} from "@/lib/features/learn/learnTypes";
import { aiKeyFormSchema } from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";
import { Page, PageHeader } from "@/components/shared/Page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import { LearnInlineError } from "./LearnInlineError";
import { ModelPicker } from "./ModelPicker";

const PROVIDERS: LearnAiProvider[] = ["gemini", "claude", "openai"];

const KEY_NOTES: Record<LearnAiProvider, string> = {
  gemini: "Free plan available in Google AI Studio (with tight limits). Supports reading, grading, TTS, and STT.",
  claude: "Paid: add credit in the Claude Console first (from $5). Supports reading and grading.",
  openai: "Paid: add credit in the OpenAI Platform (Billing) first. Supports reading, grading, TTS, and STT.",
};

export default function LearnSettings() {
  const { data, isLoading, isError, error } = useAiSettings();
  const settings = data?.data.settings;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
      <Page width="narrow">
        <PageHeader
          eyebrow="Learn"
          title="Learn settings"
          description="Learn's AI runs on your own Gemini, Claude, or OpenAI key: your live models sync automatically, and your provider bills you directly."
        />
        {isLoading && (
          <div className="space-y-6">
            <Skeleton className="h-64" />
            <Skeleton className="h-48" />
          </div>
        )}
        {isError && <p className="text-sm text-destructive">{getErrorMessage(error, "We couldn't load your settings.")}</p>}
        {settings && (
          <div className="space-y-6">
            <Card className="border bg-card">
              <CardHeader>
                <CardTitle className="text-xl font-bold">AI keys</CardTitle>
                <CardDescription>
                  We verify each key with its provider and sync your account&apos;s available models before saving. Keys
                  are stored encrypted and never shown again: only their last 4 characters.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 border p-3">
                {PROVIDERS.map((provider) => (
                  <KeyRow key={provider} provider={provider} settings={settings} />
                ))}
              </CardContent>
            </Card>
            <DefaultsCard settings={settings} />
            <AudioSettingsCard settings={settings} />
          </div>
        )}
      </Page>
    </div>
  );
}

// ---------------------------------------------------------------- one AI's key

function KeyRow({ provider, settings }: { provider: LearnAiProvider; settings: LearnAiSettings }) {
  const info = settings.providers[provider];
  const name = LEARN_AI_PROVIDER_LABELS[provider];
  const saveKey = useSaveAiKey();
  const refreshModels = useRefreshAiKeyModels();
  const removeKey = useRemoveAiKey();
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const showForm = !info.hasKey || editing;

  const syncedSummary = (() => {
    if (!info.hasKey) return null;
    const parts: string[] = [`${info.models.length} chat`];
    if (provider === "gemini") {
      parts.push(`${settings.audio.ttsModels.length} TTS`, `${settings.audio.sttModels.length} STT`);
    } else if (provider === "openai") {
      parts.push(`${settings.audio.openaiTtsModels.length} TTS`, `${settings.audio.openaiSttModels.length} STT`);
    }
    const syncedTime = info.modelsSyncedAt ? ` · synced ${format(new Date(info.modelsSyncedAt), "d MMM yyyy")}` : "";
    return `${parts.join(" · ")} models${syncedTime}`;
  })();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = aiKeyFormSchema.safeParse({ key });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Please paste a valid key.");
      return;
    }
    setProblem(null);
    try {
      await saveKey.mutateAsync({ provider, key: parsed.data.key });
      toast.success(`${name} key saved.`);
      setKey("");
      setShowKey(false);
      setEditing(false);
    } catch (error) {
      setProblem(getErrorMessage(error, "We couldn't save your key. Please try again."));
    }
  };

  const refresh = async () => {
    setProblem(null);
    try {
      await refreshModels.mutateAsync(provider);
      toast.success(`${name} models refreshed.`);
    } catch (error) {
      setProblem(getErrorMessage(error, `We couldn't refresh ${name} models.`));
    }
  };

  const remove = async () => {
    setProblem(null);
    try {
      await removeKey.mutateAsync(provider);
      toast.success(`${name} key removed.`);
      setConfirming(false);
    } catch (error) {
      setConfirming(false);
      setProblem(getErrorMessage(error, "We couldn't remove your key."));
    }
  };

  return (
    <section className="space-y-3 border bg-background/50 p-4 shadow-sm" aria-label={`${name} key`}>
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 space-y-0.5">
          <p className="font-bold">{name}</p>
          <p className="text-sm text-muted-foreground" data-testid={`${provider}-key-status`}>
            {info.hasKey
              ? `Key saved: …${info.keyHint}${info.keySavedAt ? `, ${format(new Date(info.keySavedAt), "d MMM yyyy")}` : ""}`
              : "No key yet"}
          </p>
          {syncedSummary && (
            <p className="text-xs text-muted-foreground" data-testid={`${provider}-models-synced`}>
              {syncedSummary}
            </p>
          )}
        </div>
        {info.hasKey && !editing && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshModels.isPending}
              onClick={() => void refresh()}
              aria-label={`Refresh ${name} models`}
            >
              {refreshModels.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {refreshModels.isPending ? "Refreshing..." : "Refresh models"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Replace key
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirming(true)}
              aria-label={`Remove the ${name} key`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>

      {!showForm && problem && (
        <p
          className="border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          {problem}
        </p>
      )}

      {showForm && (
        <form onSubmit={submit} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${provider}-key`} className="text-xs font-semibold">
              Your {name} API key
            </Label>
            <FieldCounter count={key.length} max={LEARN_AI_KEY_MAX_LENGTH} />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex min-w-0 flex-1 gap-1.5">
              <Input
                id={`${provider}-key`}
                type="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                value={key}
                onChange={(event) => {
                  setKey(event.target.value);
                  setProblem(null);
                }}
                placeholder="Paste your key"
                maxLength={LEARN_AI_KEY_MAX_LENGTH}
                aria-invalid={problem !== null}
                className={cn("font-mono", !showKey && "mask-secret")}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0 px-2.5 text-xs"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? `Hide ${name} key` : `Show ${name} key`}
              >
                {showKey ? "Hide" : "Show"}
              </Button>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={saveKey.isPending || !key.trim()} className="font-bold">
                {saveKey.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {saveKey.isPending ? "Checking..." : "Save key"}
              </Button>
              {editing && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditing(false);
                    setKey("");
                    setShowKey(false);
                    setProblem(null);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>
          {problem && (
            <p
              className="border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              role="alert"
            >
              {problem}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {KEY_NOTES[provider]}{" "}
            <a
              href={LEARN_AI_KEY_LINKS[provider]}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline"
            >
              Get a {name} key <ExternalLink className="h-3 w-3" />
            </a>
          </p>
        </form>
      )}

      <ConfirmDeleteDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove your ${name} key?`}
        description={`Chats that use ${name} won't answer until you add a key again. Your chats are kept.`}
        confirmLabel="Remove key"
        pending={removeKey.isPending}
        onConfirm={() => void remove()}
      />
    </section>
  );
}

// ---------------------------------------------------------------- defaults

function DefaultsCard({ settings }: { settings: LearnAiSettings }) {
  const update = useUpdateAiSettings();
  const [saveError, setSaveError] = useState<string | null>(null);

  const change = async (input: {
    provider?: LearnAiProvider;
    geminiModel?: string;
    claudeModel?: string;
    openaiModel?: string;
  }) => {
    setSaveError(null);
    try {
      await update.mutateAsync(input);
      toast.success("Saved.");
    } catch (error) {
      setSaveError(getErrorMessage(error, "We couldn't save that."));
    }
  };

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">New chats</CardTitle>
        <CardDescription>
          The AI and model a new chat starts with. Each chat can switch its own model from the dropdown at its top.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 border p-3">
        <LearnInlineError message={saveError} onDismiss={() => setSaveError(null)} />
        <div className="space-y-2 border bg-background/50 p-4 shadow-sm">
          <p className="text-sm font-bold" id="default-ai-label">
            Default AI
          </p>
          <div className="inline-flex flex-wrap border bg-background p-0.5" role="radiogroup" aria-labelledby="default-ai-label">
            {PROVIDERS.map((provider) => {
              const active = settings.provider === provider;
              const hasKey = settings.providers[provider].hasKey;
              return (
                <button
                  key={provider}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!hasKey || update.isPending}
                  onClick={() => !active && void change({ provider })}
                  title={hasKey ? undefined : "Add a key first"}
                  className={cn(
                    "px-3 py-1.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                    active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {LEARN_AI_PROVIDER_LABELS[provider]}
                </button>
              );
            })}
          </div>
          {settings.provider === null && (
            <p className="text-xs text-muted-foreground">Add a key above to pick an AI.</p>
          )}
        </div>

        {PROVIDERS.filter((provider) => settings.providers[provider].hasKey).map((provider) => {
          const info = settings.providers[provider];
          const name = LEARN_AI_PROVIDER_LABELS[provider];
          return (
            <div key={provider} className="flex flex-col justify-between gap-2 border bg-background/50 p-4 shadow-sm sm:flex-row sm:items-center">
              <div className="space-y-0.5">
                <p className="text-sm font-bold">Default {name} model</p>
                <p className="text-xs text-muted-foreground">
                  {info.models.length > 0
                    ? `The one marked Default is the cheap, reliable choice. Search across ${info.models.length} synced models.`
                    : `No ${name} chat models synced yet. Click Refresh models above.`}
                </p>
              </div>
              {info.models.length > 0 && (
                <ModelPicker
                  value={info.model ?? undefined}
                  options={info.models}
                  onValueChange={(model) => {
                    if (provider === "gemini") void change({ geminiModel: model });
                    else if (provider === "claude") void change({ claudeModel: model });
                    else void change({ openaiModel: model });
                  }}
                  ariaLabel={`Default ${name} model`}
                  disabled={update.isPending}
                  className="w-full text-sm sm:w-64"
                />
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- audio (TTS & STT)

const AUDIO_ENGINES: LearnAudioEngine[] = ["browser", "gemini", "openai"];

function AudioSettingsCard({ settings }: { settings: LearnAiSettings }) {
  const update = useUpdateAiSettings();
  const [audioError, setAudioError] = useState<string | null>(null);
  const hasGeminiKey = settings.providers.gemini.hasKey;
  const hasOpenAiKey = settings.providers.openai.hasKey;
  const audio = settings.audio;

  const change = async (input: {
    ttsEngine?: LearnAudioEngine;
    ttsModel?: string;
    ttsVoice?: string;
    openaiTtsModel?: string;
    openaiTtsVoice?: string;
    sttEngine?: LearnAudioEngine;
    sttModel?: string;
    openaiSttModel?: string;
  }) => {
    setAudioError(null);
    try {
      await update.mutateAsync(input);
      toast.success("Audio settings saved.");
    } catch (error) {
      setAudioError(getErrorMessage(error, "We couldn't save your audio settings."));
    }
  };

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">Audio (Listen &amp; Dictate)</CardTitle>
        <CardDescription>
          Free browser voice and dictation work for everyone. Add a Gemini or OpenAI key above to unlock AI voices and
          audio file transcription (Claude has no voice API).
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 border p-3">
        <LearnInlineError message={audioError} onDismiss={() => setAudioError(null)} />
        {/* Text-to-Speech engine */}
        <div className="space-y-3 border bg-background/50 p-4 shadow-sm">
          <div className="space-y-2.5">
            <div className="space-y-0.5">
              <p className="text-sm font-bold" id="tts-engine-label">
                Read aloud (Text-to-Speech)
              </p>
              <p className="text-xs text-muted-foreground">Used when listening to documents and AI tutor answers.</p>
            </div>
            <div
              className="inline-flex max-w-full flex-nowrap overflow-x-auto border bg-background p-0.5"
              role="radiogroup"
              aria-labelledby="tts-engine-label"
            >
              {AUDIO_ENGINES.map((engine) => {
                const active = audio.ttsEngine === engine;
                const disabled =
                  (engine === "gemini" && !hasGeminiKey) || (engine === "openai" && !hasOpenAiKey);
                const disabledTitle =
                  engine === "gemini"
                    ? "Add a Gemini key above to use Gemini voices"
                    : engine === "openai"
                      ? "Add an OpenAI key above to use OpenAI voices"
                      : undefined;
                return (
                  <button
                    key={engine}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled || update.isPending}
                    onClick={() => !active && void change({ ttsEngine: engine })}
                    title={disabled ? disabledTitle : undefined}
                    className={cn(
                      "whitespace-nowrap px-3 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {LEARN_AUDIO_ENGINE_LABELS[engine]}
                  </button>
                );
              })}
            </div>
          </div>

          {hasGeminiKey && (
            <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Gemini TTS model</Label>
                {audio.ttsModels.length > 0 ? (
                  <ModelPicker
                    value={audio.ttsModel ?? undefined}
                    options={audio.ttsModels}
                    onValueChange={(ttsModel) => void change({ ttsModel })}
                    ariaLabel="Gemini TTS model"
                    disabled={update.isPending}
                    align="start"
                    className="w-full"
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No Gemini TTS models synced yet. Click Refresh models above.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Gemini voice</Label>
                <Select
                  value={audio.ttsVoice}
                  onValueChange={(ttsVoice) => void change({ ttsVoice })}
                  disabled={update.isPending}
                >
                  <SelectTrigger className="h-9 text-xs" aria-label="Gemini voice">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {audio.ttsVoices.map((v) => (
                      <SelectItem key={v.id} value={v.id} className="text-xs">
                        {v.label} · {v.description}
                        {v.isDefault && (
                          <span className="ml-1.5 bg-primary/15 px-1 py-px text-[11px] font-semibold text-primary">
                            Default
                          </span>
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {hasOpenAiKey && (
            <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">OpenAI TTS model</Label>
                {audio.openaiTtsModels.length > 0 ? (
                  <ModelPicker
                    value={audio.openaiTtsModel ?? undefined}
                    options={audio.openaiTtsModels}
                    onValueChange={(openaiTtsModel) => void change({ openaiTtsModel })}
                    ariaLabel="OpenAI TTS model"
                    disabled={update.isPending}
                    align="start"
                    className="w-full"
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No OpenAI TTS models synced yet. Click Refresh models above.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">OpenAI voice</Label>
                <Select
                  value={audio.openaiTtsVoice}
                  onValueChange={(openaiTtsVoice) => void change({ openaiTtsVoice })}
                  disabled={update.isPending}
                >
                  <SelectTrigger className="h-9 text-xs" aria-label="OpenAI voice">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {audio.openaiTtsVoices.map((v) => (
                      <SelectItem key={v.id} value={v.id} className="text-xs">
                        {v.label} · {v.description}
                        {v.isDefault && (
                          <span className="ml-1.5 bg-primary/15 px-1 py-px text-[11px] font-semibold text-primary">
                            Default
                          </span>
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>

        {/* Speech-to-Text engine */}
        <div className="space-y-3 border bg-background/50 p-4 shadow-sm">
          <div className="space-y-2.5">
            <div className="space-y-0.5">
              <p className="text-sm font-bold" id="stt-engine-label">
                Voice notes &amp; dictation (Speech-to-Text)
              </p>
              <p className="text-xs text-muted-foreground">
                Browser dictation works live in Chrome/Edge; Gemini and OpenAI work in every browser and transcribe audio files.
              </p>
            </div>
            <div
              className="inline-flex max-w-full flex-nowrap overflow-x-auto border bg-background p-0.5"
              role="radiogroup"
              aria-labelledby="stt-engine-label"
            >
              {AUDIO_ENGINES.map((engine) => {
                const active = audio.sttEngine === engine;
                const disabled =
                  (engine === "gemini" && !hasGeminiKey) || (engine === "openai" && !hasOpenAiKey);
                const disabledTitle =
                  engine === "gemini"
                    ? "Add a Gemini key above to use Gemini transcription"
                    : engine === "openai"
                      ? "Add an OpenAI key above to use OpenAI transcription"
                      : undefined;
                return (
                  <button
                    key={engine}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled || update.isPending}
                    onClick={() => !active && void change({ sttEngine: engine })}
                    title={disabled ? disabledTitle : undefined}
                    className={cn(
                      "whitespace-nowrap px-3 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {LEARN_AUDIO_ENGINE_LABELS[engine]}
                  </button>
                );
              })}
            </div>
          </div>

          {(hasGeminiKey || hasOpenAiKey) && (
            <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2">
              {hasGeminiKey && (
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Gemini transcription model</Label>
                  {audio.sttModels.length > 0 ? (
                    <ModelPicker
                      value={audio.sttModel ?? undefined}
                      options={audio.sttModels}
                      onValueChange={(sttModel) => void change({ sttModel })}
                      ariaLabel="Gemini transcription model"
                      disabled={update.isPending}
                      align="start"
                      className="w-full"
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No Gemini transcription models synced yet. Click Refresh models above.
                    </p>
                  )}
                </div>
              )}

              {hasOpenAiKey && (
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">OpenAI transcription model</Label>
                  {audio.openaiSttModels.length > 0 ? (
                    <ModelPicker
                      value={audio.openaiSttModel ?? undefined}
                      options={audio.openaiSttModels}
                      onValueChange={(openaiSttModel) => void change({ openaiSttModel })}
                      ariaLabel="OpenAI transcription model"
                      disabled={update.isPending}
                      align="start"
                      className="w-full"
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No OpenAI transcription models synced yet. Click Refresh models above.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
