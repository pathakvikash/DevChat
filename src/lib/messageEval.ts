import { prisma } from "@/lib/db";
import type { TraceStatus } from "@/lib/observability";

// One MessageEval row per assistant reply. This file fills what needs no model; the classifier columns
// (useCase, difficulty, needsCodeExecution, correctnessScore, labelModel) are written elsewhere, later.

type Part = { type?: string; text?: string; toolName?: string; state?: string };

const DELEGATED = new Set(["runAgent", "messageAgent", "sendToChat", "Task"]);
const ASKED = new Set(["askClarification", "presentPlan"]);
const CODE = new Set(["executeCode", "Bash"]);

export function deriveEval(parts: Part[], status: TraceStatus, errorMsg?: string | null) {
  const tools = new Set(
    parts.flatMap((p) =>
      p.type?.startsWith("tool-") ? [p.type.slice(5)] : p.type === "dynamic-tool" && p.toolName ? [p.toolName] : [],
    ),
  );
  const has = (names: Set<string>) => [...tools].some((t) => names.has(t));
  const choice = has(DELEGATED)
    ? "delegated"
    : has(ASKED)
      ? "asked_question"
      : tools.size
        ? "used_tools"
        : parts.some((p) => p.type === "text" && p.text?.trim())
          ? "answered"
          : null;
  const issueType =
    status === "aborted"
      ? "none"
      : status === "error"
        ? /timed? ?out|ETIMEDOUT/i.test(errorMsg ?? "")
          ? "timeout"
          : "provider_error"
        : status === "truncated"
          ? "truncated"
          : parts.some((p) => p.state === "output-error")
            ? "tool_error"
            : "none";
  return { choice, issueType, usedCodeExecution: has(CODE), completed: status === "success" };
}

/** Never throws: an eval row must not fail a saved reply. */
export async function recordMessageEval(a: {
  messageId: string;
  conversationId: string;
  traceId: string | null;
  parts: Part[];
  status: TraceStatus;
  errorMsg?: string | null;
}): Promise<void> {
  if (!a.traceId) return; // no trace was written (temporary chat, failure): no eval either
  try {
    const prompt = await prisma.message.findFirst({
      where: { conversationId: a.conversationId, role: "user" },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    const data = { promptMessageId: prompt?.id ?? null, traceId: a.traceId, ...deriveEval(a.parts, a.status, a.errorMsg) };
    await prisma.messageEval.upsert({
      where: { messageId: a.messageId },
      create: { messageId: a.messageId, ...data },
      update: data,
    });
  } catch (e) {
    console.error("[messageEval] failed to record:", e);
  }
}
