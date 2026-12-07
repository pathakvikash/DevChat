"use client";

import { useState, useCallback } from "react";
import { runWebSearch, formatWebSearchResults } from "./webSearch";
import type { ToastAction } from "@/app/components/Toast";
import { hasApprovalCards } from "@/lib/utils/messageParts";

interface UseMessageActionsOptions {
  conversationId: string;
  messages: any[];
  setMessages: React.Dispatch<React.SetStateAction<any[]>>;
  status: string;
  sendMessage: (...args: any[]) => any;
  regenerate: (...args: any[]) => any;
  addToolResult: (...args: any[]) => void;
  toast: (msg: string, type: "success" | "error" | "info", action?: ToastAction) => void;
  /** A temporary chat is deleted when left, so its fork's toast has no link back. */
  temporary?: boolean;
  /** The fork exists: the pane shows it in place of the original. */
  onForked: (id: string) => void;
  /** A delete went through: the pane drops what hung on the old tail and reloads the saved chat. */
  onDeleted: () => void;
}

export function useMessageActions({
  conversationId,
  messages,
  setMessages,
  status,
  sendMessage,
  regenerate,
  addToolResult,
  toast,
  temporary = false,
  onForked,
  onDeleted,
}: UseMessageActionsOptions) {
  const [regenModal, setRegenModal] = useState<{
    type: "retry" | "message";
    messageId?: string;
    userMessageText: string;
    userCreatedAt?: string;
    userMessageIdx?: number;
  } | null>(null);

  const handleClarificationAnswer = useCallback(
    async (toolCallId: string, answer: string) => {
      if (status === "submitted" || status === "streaming") return;
      addToolResult({
        tool: "askClarification",
        toolCallId,
        output: answer,
      });
      // Approval cards next to it: the SDK auto-send fires once every card and this answer are in.
      if (hasApprovalCards(messages.at(-1)?.parts)) return;
      const msgCount = messages.length;
      try {
        await sendMessage({ parts: [{ type: "text" as const, text: answer }] });
        setMessages((prev: any[]) => (prev as any[]).filter((_, i) => i !== msgCount));
      } catch (e) {
        console.error("[clarification] sendMessage failed:", e);
      }
    },
    [addToolResult, sendMessage, messages.length, setMessages, status],
  );

  const handleUiSubmit = useCallback(
    (text: string): boolean => {
      if (status === "submitted" || status === "streaming") return false;
      sendMessage({ parts: [{ type: "text" as const, text }] }).catch((e: unknown) =>
        console.error("[ui-submit] sendMessage failed:", e),
      );
      return true;
    },
    [sendMessage, status],
  );

  /** True when the edit is stored; on false the editor stays open with the draft. */
  async function handleEditMessage(messageId: string, content: string): Promise<boolean> {
    const snapshot = messages;
    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages/${messageId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok && res.status !== 404) throw new Error("Failed to update message");
      if (res.ok) {
        const updated = await res.json();
        setMessages((prev: any[]) =>
          prev.map((m) => (m.id === messageId ? { ...m, parts: updated.parts ?? m.parts } : m)),
        );
      } else {
        setMessages((prev: any[]) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, parts: [...(m.parts ?? []).filter((p: any) => p?.type === "data-web-text"), { type: "text", text: content }] }
              : m,
          ),
        );
      }
      return true;
    } catch (error) {
      console.error("Failed to edit message:", error);
      toast("Failed to edit message", "error");
      setMessages(() => snapshot);
      return false;
    }
  }

  async function handleDeleteMessage(messageId: string) {
    if (status === "streaming" || status === "submitted") {
      toast("Stop the reply first, then delete", "info");
      return;
    }
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;
    const after = messages.length - idx - 1;
    const ask =
      after === 0
        ? "Delete this message?"
        : after === 1
          ? "Delete this message and the message after it?"
          : `Delete this message and the ${after} messages after it?`;
    if (!confirm(ask)) return;

    const snapshot = messages;
    // Everything after a message was written in reply to it, so it goes too.
    setMessages(snapshot.slice(0, idx));
    // Put the cut messages back; whatever was added after the cut (a turn started meanwhile) stays after them.
    // A rebuild in the meantime can hold messages the snapshot already has, so those are skipped.
    const kept = new Set(snapshot.map((m: any) => m.id));
    const restore = () => setMessages((prev: any[]) => [...snapshot, ...prev.slice(idx).filter((m) => !kept.has(m.id))]);
    try {
      // Some of these ids may have no saved row (a rejected send, client-only results); the server cuts at the earliest saved one.
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromIds: snapshot.slice(idx).map((m) => m.id) }),
      });
      if (!res.ok) {
        console.error(`Failed to delete message (server returned ${res.status})`);
        toast("Failed to delete message", "error");
        restore();
      } else onDeleted();
    } catch (error) {
      console.error("Failed to delete message:", error);
      toast("Failed to delete message", "error");
      restore();
    }
  }

  async function handleForkMessage(messageId: string) {
    try {
      const res = await fetch(`/api/conversations/${conversationId}/fork`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId }),
      });
      if (!res.ok) throw new Error(`Fork failed (${res.status})`);
      const { id } = await res.json();
      window.dispatchEvent(new Event("vas:chat-forked"));
      toast(
        "Forked this chat",
        "success",
        temporary ? undefined : { label: "Open original", href: `/c/${conversationId}` },
      );
      onForked(id);
    } catch (error) {
      console.error("Failed to fork conversation:", error);
      toast("Couldn't fork this chat", "error");
    }
  }

  const handleRegenerateMessage = useCallback(
    (messageId: string) => {
      if (status === "streaming" || status === "submitted") return;

      const msgs = messages as any[];
      const targetIdx = msgs.findIndex((m) => m.id === messageId);
      if (targetIdx < 0 || msgs[targetIdx]?.role !== "assistant") return;

      let userIdx = targetIdx - 1;
      while (userIdx >= 0 && msgs[userIdx]?.role !== "user") userIdx--;
      if (userIdx < 0) return;

      const userMsg = msgs[userIdx];
      const parts = (userMsg.parts || []) as any[];
      const userText = parts
        .filter((p: any) => p.type === "text")
        .map((p: any) => p.text)
        .join("");

      setRegenModal({
        type: "message",
        messageId,
        userMessageText: userText,
        userMessageIdx: userIdx,
      });
    },
    [messages, status, conversationId],
  );

  const handleRegenExecute = useCallback(
    async (mode: "retry" | "think" | "search", additionalInput: string) => {
      const ctx = regenModal;
      setRegenModal(null);
      if (!ctx) return;

      let modifiedText = ctx.userMessageText;

      switch (mode) {
        case "think":
          modifiedText =
            "Think through this carefully, step by step. Verify your reasoning before answering.\n\n" +
            modifiedText;
          break;
        case "search": {
          const query = ctx.userMessageText.slice(0, 200);
          try {
            const results = await runWebSearch(query);
            if (results.length > 0) {
              const formatted = formatWebSearchResults(results);
              modifiedText = `[Web Search Results]\n${formatted}\n\n---\n\nOriginal request: ${ctx.userMessageText}`;
            }
          } catch (e) {
            console.error("[regen] web search failed:", e);
          }
          break;
        }
      }

      if (additionalInput.trim()) {
        modifiedText += "\n\n[Additional instructions: " + additionalInput.trim() + "]";
      }

      if (!modifiedText.trim()) return;

      if (ctx.type === "retry") {
        const msgs = messages as any[];
        let lastUserIdx = -1;
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i]?.role === "user") {
            lastUserIdx = i;
            break;
          }
        }
        if (lastUserIdx >= 0) {
          setMessages(msgs.slice(0, lastUserIdx + 1) as any);
        }

        if (ctx.userCreatedAt) {
          try {
            await fetch(
              `/api/conversations/${conversationId}/messages?afterTimestamp=${encodeURIComponent(ctx.userCreatedAt)}`,
              { method: "DELETE" },
            );
          } catch (e) {
            console.error("[handleRegenExecute] failed to delete messages:", e);
            toast("Failed to regenerate", "error");
          }
        }

        try {
          await regenerate({ parts: [{ type: "text" as const, text: modifiedText }] });
        } catch (e) {
          console.error("[handleRegenExecute] regenerate failed:", e);
          toast("Failed to regenerate", "error");
        }
      } else if (ctx.type === "message" && ctx.messageId && ctx.userMessageIdx !== undefined) {
        const msgs = messages as any[];
        setMessages(msgs.slice(0, ctx.userMessageIdx + 1) as any);

        try {
          await fetch(`/api/conversations/${conversationId}/messages/${ctx.messageId}/branch`, {
            method: "POST",
          });
        } catch (e) {
          console.error("[handleRegenExecute] failed to branch messages:", e);
          toast("Failed to regenerate message", "error");
        }

        try {
          await regenerate({ parts: [{ type: "text" as const, text: modifiedText }] });
        } catch (e) {
          console.error("[handleRegenExecute] regenerate failed:", e);
          toast("Failed to regenerate message", "error");
        }
      }
    },
    [regenModal, conversationId, messages, setMessages, regenerate, toast],
  );

  return {
    regenModal,
    setRegenModal,
    handleClarificationAnswer,
    handleUiSubmit,
    handleEditMessage,
    handleDeleteMessage,
    handleForkMessage,
    handleRegenerateMessage,
    handleRegenExecute,
  };
}
