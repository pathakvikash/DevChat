"use client";

import { memo, useState, useCallback, useEffect, useRef } from "react";
import FileAttachments from "./FileAttachments";
import ThinkingBlock from "./ThinkingBlock";
import TypingIndicator from "./TypingIndicator";
import MessageContent from "./MessageContent";
import MessageActions from "./MessageActions";
import MessageEditor, { EditActions } from "./MessageEditor";
import MarkdownMessage from "./MarkdownMessage";
import ToolInvocation from "./ToolInvocation";
import { SideFold } from "./sidechat/SideFold";
import CompressionEvent from "./CompressionEvent";
import { AgentBadge } from "./AgentMessageBubble";
import { parseAgentMessagePart } from "@/lib/chat/agentMessages";
import { splitThinking } from "@/lib/utils/splitThinking";
import {
  findCompressionEvent,
  type FilePart,
  type ToolPart,
  type AnyPart,
} from "@/lib/utils/messageParts";

interface MessageBubbleProps {
  role: "user" | "assistant" | "system" | "compression";
  content: string;
  messageId?: string;
  fileParts?: FilePart[];
  toolParts?: ToolPart[];
  allParts?: AnyPart[];
  reasoning?: string;
  isStreaming?: boolean;
  createdAt?: Date | string;
  onEdit?: (messageId: string, content: string) => Promise<boolean>;
  onDelete?: (messageId: string) => Promise<void>;
  onFork?: (messageId: string) => Promise<void>;
  onRegenerateMessage?: (messageId: string) => void;
  onOpenArtifact?: (id: string) => void;
  onClarificationAnswer?: (toolCallId: string, answer: string) => void;
  onUiSubmit?: (text: string) => boolean;
  /** Plan mode, last reply with no plan card: offers "Approve plan" under it. */
  onApprovePlan?: () => void;
  /** Explains the button for a model without tools. */
  planCaption?: string;
  feedback?: { id: string; rating: number; comment?: string | null } | null;
  /** Side chat: no bubble for replies, a subtle one for the user, and an actions row that folds tools. */
  compact?: boolean;
  /** Compact: the actions row stays visible (the last reply). Otherwise it shows on hover. */
  pinActions?: boolean;
  /** Compact, assistant replies: "Send to main" in the actions row. */
  sendToMain?: { title: string; text: string; onSend: (text: string) => void };
}

function MessageBubble({
  role,
  content,
  messageId,
  fileParts = [],
  toolParts = [],
  allParts = [],
  reasoning = "",
  isStreaming = false,
  createdAt,
  onEdit,
  onDelete,
  onFork,
  onRegenerateMessage,
  onOpenArtifact,
  onClarificationAnswer,
  onUiSubmit,
  onApprovePlan,
  planCaption,
  feedback,
  compact = false,
  pinActions = false,
  sendToMain,
}: MessageBubbleProps) {
  const { thinking: inlineThinking, content: cleanContent } =
    splitThinking(content);
  const combinedThinking = [reasoning, inlineThinking]
    .filter(Boolean)
    .join("\n\n");
  const isUser = role === "user";
  // A message another chat sent is a user-role message with an agent part: neutral style, labelled (UX 3.12).
  const agentSender = isUser ? (allParts ?? []).map((p) => parseAgentMessagePart(p)).find((d) => d !== null) ?? null : null;

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [saving, setSaving] = useState(false);

  const startEditing = useCallback(() => {
    setDraft(content);
    setIsEditing(true);
  }, [content]);

  const rootRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const closeEditor = useCallback(() => {
    refocus.current = true;
    setIsEditing(false);
  }, []);
  // After Save or Cancel, focus goes back to this message's Edit button (the editor's buttons are gone).
  useEffect(() => {
    if (isEditing || !refocus.current) return;
    refocus.current = false;
    rootRef.current?.querySelector<HTMLElement>('[aria-label="Edit message"]')?.focus();
  }, [isEditing]);

  const cancelEditing = useCallback(() => {
    if (!saving) closeEditor();
  }, [saving, closeEditor]);

  const canSave = draft.trim() !== "";
  const saveEditing = useCallback(async () => {
    if (!messageId || !onEdit || saving || !canSave) return;
    if (draft === content) {
      closeEditor();
      return;
    }
    setSaving(true);
    try {
      // A failed save keeps the editor open with the draft (the handler has already shown the error).
      if (await onEdit(messageId, draft)) closeEditor();
    } finally {
      setSaving(false);
    }
  }, [messageId, onEdit, saving, canSave, draft, content, closeEditor]);

  if (role === "compression") {
    const compressionPart = findCompressionEvent(allParts || []);
    if (compressionPart) {
      return (
        <CompressionEvent
          summary={compressionPart.summary}
          compressedAt={compressionPart.compressedAt}
          beforeTokens={compressionPart.beforeTokens}
          afterTokens={compressionPart.afterTokens}
          reductionPercent={compressionPart.reductionPercent}
          beforeMessages={compressionPart.beforeMessages}
        />
      );
    }
    return null;
  }

  const showEditor = isEditing && isUser;

  return (
    <div ref={rootRef} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`
          relative group flex flex-col min-w-0
          ${compact && !isUser ? "w-full max-w-full" : "max-w-[85%]"}
          ${isUser ? "items-end" : "items-start"}
        `}
      >
        <div
          className={
            compact
              ? isUser
                ? "relative w-fit max-w-full rounded-2xl bg-white/5 px-4 py-2.5 text-[var(--foreground)]"
                : "relative w-full min-w-0 text-[15px] leading-7 text-[var(--foreground)]"
              : `
            w-fit max-w-full rounded-[var(--glass-radius-xl)] px-4 py-3 relative
            ${showEditor ? "focus-within:ring-1 focus-within:ring-white/40" : ""}
            ${isUser && !agentSender
              ? "glass-button-primary text-white"
              : "glass-card text-[var(--foreground)]"
            }
          `
          }
        >
          {agentSender && <AgentBadge sender={agentSender} />}
          <FileAttachments fileParts={fileParts} />

          {!isUser && combinedThinking && (
            compact ? (
              <SideFold label="Reasoning">
                <ThinkingBlock text={combinedThinking} streaming={isStreaming && !cleanContent} />
              </SideFold>
            ) : (
              <ThinkingBlock
                text={combinedThinking}
                streaming={isStreaming && !cleanContent}
              />
            )
          )}

          {showEditor ? (
            <MessageEditor
              value={draft}
              onChange={setDraft}
              onSave={() => void saveEditing()}
              onCancel={cancelEditing}
              saving={saving}
            />
          ) : allParts && allParts.length > 0 ? (
            <MessageContent
              role={role}
              allParts={allParts}
              toolParts={toolParts}
              isUser={isUser}
              isStreaming={isStreaming}
              onOpenArtifact={onOpenArtifact}
              onClarificationAnswer={onClarificationAnswer}
              onUiSubmit={onUiSubmit}
              onRetry={messageId && onRegenerateMessage ? () => onRegenerateMessage(messageId) : undefined}
              compact={compact}
              markdown={agentSender?.from === "workflow"}
            />
          ) : (
            <>
              {(isUser ? content : cleanContent) && (
                <div className={isUser ? "" : "max-w-2xl"}>
                  {isUser ? (
                    <div className="whitespace-pre-wrap break-words">
                      {content}
                    </div>
                  ) : (
                    <>
                      <MarkdownMessage content={cleanContent} streaming={isStreaming} />
                      {isStreaming && !toolParts.length && (
                        <span className="ml-1 animate-pulse">▊</span>
                      )}
                    </>
                  )}
                </div>
              )}

              {toolParts.length > 0 && (
                <div
                  className={(isUser ? content : cleanContent) ? "mt-2" : ""}
                >
                  {toolParts.map((p, i) => (
                    <ToolInvocation
                      key={`${p.toolCallId || i}-${p.state || p.type}-${i}`}
                      part={p}
                      allParts={toolParts}
                      onOpenArtifact={onOpenArtifact}
                      onClarificationAnswer={onClarificationAnswer}
                      isStreaming={isStreaming}
                    />
                  ))}
                </div>
              )}
            </>
          )}

          {onApprovePlan && !isStreaming && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onApprovePlan}
                className="h-8 px-3 text-xs rounded-[var(--glass-radius-sm)] glass-button-primary text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent-strong)]"
              >
                Approve plan
              </button>
              {planCaption && <span className="text-xs text-zinc-400">{planCaption}</span>}
            </div>
          )}
          {!content &&
            !combinedThinking &&
            fileParts.length === 0 &&
            toolParts.length === 0 &&
            !showEditor && (
              // A streaming assistant bubble with nothing to show yet: the model
              // is still starting or thinking, so say so instead of "...".
              isStreaming && !isUser ? (
                <TypingIndicator isVisible compact label="Thinking…" />
              ) : (
                <div className="text-zinc-400 italic">
                  {isUser ? "(empty message)" : "..."}
                </div>
              )
            )}
        </div>

        {showEditor && <EditActions onSave={() => void saveEditing()} onCancel={cancelEditing} saving={saving} canSave={canSave} />}
        {!showEditor && <MessageActions
          messageId={messageId}
          isUser={isUser}
          isStreaming={isStreaming}
          content={content}
          createdAt={createdAt}
          initialFeedback={feedback?.rating ?? null}
          initialComment={feedback?.comment ?? null}
          onEdit={onEdit}
          onDelete={onDelete}
          onFork={onFork}
          onStartEditing={startEditing}
          onRegenerateMessage={onRegenerateMessage}
          compact={compact}
          pinned={pinActions}
          sendToMain={sendToMain && { text: sendToMain.text, parentTitle: sendToMain.title, onSendToMain: sendToMain.onSend }}
        />}
      </div>
    </div>
  );
}

const MessageBubbleMemo = memo(MessageBubble, (prev, next) => {
  if (prev.messageId !== next.messageId) return false;
  if (prev.role !== next.role) return false;
  if (prev.content !== next.content) return false;
  if (prev.reasoning !== next.reasoning) return false;
  if (prev.isStreaming !== next.isStreaming) return false;
  if (prev.createdAt !== next.createdAt) return false;
  if (prev.compact !== next.compact || prev.pinActions !== next.pinActions) return false;
  if (prev.sendToMain?.title !== next.sendToMain?.title || prev.sendToMain?.text !== next.sendToMain?.text) return false;
  if ((prev.feedback?.rating ?? null) !== (next.feedback?.rating ?? null)) return false;
  const prevParts = prev.allParts ?? [];
  const nextParts = next.allParts ?? [];
  if (prevParts.length !== nextParts.length) return false;
  for (let i = 0; i < prevParts.length; i++) {
    const a = prevParts[i] as any;
    const b = nextParts[i] as any;
    if (a.type !== b.type) return false;
    if (a.type === "text" && a.text !== b.text) return false;
    if (a.type === "reasoning" && (a.text ?? a.reasoning) !== (b.text ?? b.reasoning)) return false;
    if (a.type === "file" && (a.url !== b.url || a.name !== b.name)) return false;
    if (typeof a.type === "string" && a.type.startsWith("tool-")) {
      // Re-render when a tool call finishes (running → done), not only when
      // a new call appears.
      if (a.toolCallId !== b.toolCallId || a.state !== b.state || a.output !== b.output || a.errorText !== b.errorText) return false;
    }
  }
  return (
    prev.onEdit === next.onEdit &&
    prev.onDelete === next.onDelete &&
    prev.onFork === next.onFork &&
    prev.onRegenerateMessage === next.onRegenerateMessage &&
    prev.onOpenArtifact === next.onOpenArtifact &&
    prev.onClarificationAnswer === next.onClarificationAnswer &&
    prev.onUiSubmit === next.onUiSubmit &&
    prev.onApprovePlan === next.onApprovePlan &&
    prev.planCaption === next.planCaption
  );
});

export default MessageBubbleMemo;
