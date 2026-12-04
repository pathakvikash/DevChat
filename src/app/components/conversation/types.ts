import type { ChatMode } from "@/lib/chat/modes";

export type { ChatMode };

export interface Conversation {
  id: string;
  title: string;
  model: string;
  kind?: "main" | "side" | "subagent";
  parentId?: string | null;
  persona?: string;
  systemPrompt?: string;
  kbId?: string;
  webSearch: boolean;
  temperature: number;
  maxTokens?: number;
  contextLength?: number;
  topP?: number;
  totalTokens: number;
  note?: string;
  chatOnlyMode?: boolean;
  memoryDisabled?: boolean;
  generativeUiEnabled?: boolean;
  temporary?: boolean;
  forkedFrom?: { id: string; title: string } | null;
  maxToolCalls?: number;
  fallbackModel?: string | null;
  reasoningEffort?: string | null;
  workingFolder?: string | null;
  compressedSummary?: string;
  compressedAt?: string;
  compressedBeforeTokens?: number;
  compressedAfterTokens?: number;
  compressedBeforeMessages?: number;
  messages: Array<{
    id: string;
    role: string;
    content: string;
    model?: string;
    inputTokens: number;
    outputTokens: number;
    createdAt: string;
  }>;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  contextWindow: number;
  supportsTools?: boolean;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  usageCount?: number;
  /** Listed by the local bridge, not the server. */
  viaBridge?: boolean;
  /** Why it cannot be picked right now. */
  disabledReason?: string;
  /** A short note on an entry that can be picked (shown in its details). */
  hint?: string;
}

export interface ModelGroup {
  provider: string;
  models: ModelInfo[];
}

export function groupModelsByProvider(models: ModelInfo[]): ModelGroup[] {
  const grouped = models.reduce<Record<string, ModelInfo[]>>((acc, model) => {
    (acc[model.provider] ||= []).push(model);
    return acc;
  }, {});
  return Object.entries(grouped).map(([provider, models]) => ({ provider, models }));
}
