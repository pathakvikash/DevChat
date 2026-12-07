"use client";

import MarkdownMessage from "./MarkdownMessage";
import ToolInvocation from "./ToolInvocation";
import { SideToolCall } from "./sidechat/SideFold";
import {
  groupToolParts,
  type AnyPart,
  type ToolPart,
} from "@/lib/utils/messageParts";
import { useEffect, useMemo, useRef } from "react";
import { useJsonRenderMessage, Renderer, StateProvider, ActionProvider, useStateStore } from "@json-render/react";
import { boundFieldPaths, boundValues, composeUiSubmit, readableSpecFallback, sanitizeSpec, validateGenerativeUiSpec } from "@/lib/generativeUi/composeSubmit";
import { registry, SubmitOutcomeContext } from "@/lib/generativeUi/registry";
import { splitQuoteBlocks } from "@/lib/utils/quoteReply";
import { cutNotesIn } from "@/lib/utils/fileMentions";
import { AlertTriangle } from "lucide-react";

interface MessageContentProps {
  role: "user" | "assistant" | "system";
  allParts: AnyPart[];
  toolParts: ToolPart[];
  isUser: boolean;
  isStreaming: boolean;
  onOpenArtifact?: (id: string) => void;
  onClarificationAnswer?: (toolCallId: string, answer: string) => void;
  /** Generative-UI form submit; set only on the last assistant message while idle. */
  onUiSubmit?: (text: string) => boolean;
  /** Re-sends the question when the visual answer could not be drawn (the message's regenerate). */
  onRetry?: () => void;
  /** Side chat: tool calls fold to one line, and prose has no width cap. */
  compact?: boolean;
  /** A user-role message that is formatted text (a workflow's "Post to a chat"): drawn as markdown, with diagrams. */
  markdown?: boolean;
}

/** Inside the message's StateProvider: a submit reads the bound inputs from that state and ignores the action's params. */
function UiRenderer({ spec, loading, onSubmit }: { spec: any; loading: boolean; onSubmit?: (text: string) => boolean }) {
  const { getSnapshot } = useStateStore();
  // Whether the last submit actually sent something; the Button reads it after its press resolves.
  const sentRef = useRef(false);
  const outcome = useMemo(() => ({ reset: () => { sentRef.current = false; }, sent: () => sentRef.current }), []);
  // ActionProvider keeps only its first `handlers`, so route through a ref.
  const ref = useRef({ spec, onSubmit, getSnapshot });
  useEffect(() => {
    ref.current = { spec, onSubmit, getSnapshot };
  });
  const handlers = useMemo(
    () => ({
      submit: () => {
        const { spec, onSubmit, getSnapshot } = ref.current;
        const text = composeUiSubmit(boundValues(getSnapshot(), boundFieldPaths(spec)));
        sentRef.current = !!text && onSubmit?.(text) === true;
      },
    }),
    [],
  );
  return (
    <ActionProvider handlers={handlers}>
      <SubmitOutcomeContext.Provider value={outcome}>
        <Renderer spec={spec} registry={registry} loading={loading} />
      </SubmitOutcomeContext.Provider>
    </ActionProvider>
  );
}

export default function MessageContent({
  role,
  allParts,
  toolParts,
  isUser,
  isStreaming,
  onOpenArtifact,
  onClarificationAnswer,
  onUiSubmit,
  onRetry,
  compact = false,
  markdown = false,
}: MessageContentProps) {
  const isAssistant = role === "assistant";
  const merged = groupToolParts(allParts);
  // Generative UI: data-spec parts (already split from prose server-side by
  // pipeJsonRender) aren't a recognized part type in groupToolParts/the loop
  // below, so they just fall through and render nothing — this hook is only
  // for reconstructing the spec for the Renderer, not for text extraction.
  const { spec, hasSpec } = useJsonRenderMessage(allParts as any);
  const safeSpec = useMemo(() => (spec ? sanitizeSpec(spec) : spec), [spec]);
  // A real askClarification call already has its card; text-derived cards are only for models that printed the call instead.
  const textQuestions = isAssistant && !markdown && !allParts.some((p) => (p as { type?: string }).type === "tool-askClarification");
  const validSpec = useMemo(() => validateGenerativeUiSpec(safeSpec), [safeSpec]);

  return (
    <>
      {merged.map((item) => {
        if (item.type === "tool-group" && compact) {
          return (
            <SideToolCall
              key={item.key}
              part={item.parts[0]}
              allParts={item.parts}
              onOpenArtifact={onOpenArtifact}
              onClarificationAnswer={onClarificationAnswer}
              isStreaming={isStreaming}
            />
          );
        }
        if (item.type === "tool-group") {
          return (
            <ToolInvocation
              key={item.key}
              part={item.parts[0]}
              allParts={item.parts}
              onOpenArtifact={onOpenArtifact}
              onClarificationAnswer={onClarificationAnswer}
              isStreaming={isStreaming}
            />
          );
        }
        const p = item.part;
        if (p.type === "text") {
          return (
            <div key={item.key} className={isAssistant && !compact ? "max-w-2xl" : ""}>
              {isUser && !markdown ? (
                <>
                {/* `>` runs (quote-reply) get a quote style; the rest stays plain text. */}
                {splitQuoteBlocks((p as any).text ?? "").map((seg, i) =>
                  seg.type === "quote" ? (
                    <blockquote
                      key={i}
                      className="my-1.5 border-l-2 border-white/40 pl-3 italic text-white/80 whitespace-pre-wrap wrap-break-word break-all"
                    >
                      {seg.text}
                    </blockquote>
                  ) : (
                    <div key={i} className="whitespace-pre-wrap wrap-break-word break-all">
                      {seg.text}
                    </div>
                  ),
                )}
                {cutNotesIn((p as { text?: string }).text ?? "").map((note) => (
                  <p key={`cut-${note.path}`} className="mt-1 flex items-center gap-1 text-xs text-zinc-400">
                    <AlertTriangle size={12} aria-hidden className="shrink-0 text-amber-400" />
                    Trimmed: {note.path} ({note.detail} sent)
                  </p>
                ))}
                </>
              ) : (
                <MarkdownMessage content={readableSpecFallback((p as any).text ?? "")} streaming={isStreaming} fromWorkflow={isUser && markdown} questions={textQuestions} onQuestionAnswer={onUiSubmit} />
              )}
            </div>
          );
        }
        return null;
      })}
      {isAssistant && hasSpec && spec && validSpec && (
        <div className="max-w-2xl">
          <StateProvider>
            <UiRenderer spec={safeSpec} loading={isStreaming} onSubmit={onUiSubmit} />
          </StateProvider>
        </div>
      )}
      {isAssistant && hasSpec && !isStreaming && (!spec || !validSpec) && (
        <div className="max-w-2xl text-sm text-zinc-500">
          This visual answer could not be displayed.
          {onRetry && (
            <button type="button" onClick={onRetry} className="focus-ring ml-2 underline hover:text-[var(--foreground)]">
              Try again
            </button>
          )}
        </div>
      )}
      {isStreaming && !toolParts?.length && (
        <span className="ml-1 animate-pulse">▊</span>
      )}
    </>
  );
}
