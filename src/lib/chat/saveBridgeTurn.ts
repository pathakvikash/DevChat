import { z } from "zod";
import { prisma } from "@/lib/db";
import { saveUserMessage } from "@/lib/chat/saveUserMessage";
import { safePersistAssistantMessage } from "@/lib/chat/persistAssistantMessage";
import { denyOpenApprovals } from "@/lib/utils/messageParts";
import { applyFallbackTitle } from "@/lib/chat/conversationTitle";
import { recordTrace } from "@/lib/observability";
import { afterResponse, labelMessageEval, recordMessageEval } from "@/lib/messageEval";
import { BRIDGE_LOCAL_PREFIXES, BRIDGE_MODEL_PREFIX, isChromeAiModel, isTextOnlyModel } from "@/lib/bridge/constants";

/**
 * A "local bridge" turn runs on the user's own machine and never passes through this server, so the
 * page saves the finished turn here. The body is client-supplied, so only part types that render as
 * plain rows or text are accepted: no `data-*`, no `tool-<name>` (Orrery's own tools), no files or sources.
 */

export const MAX_BODY_BYTES = 2_000_000;
export { BRIDGE_MODEL_PREFIX };

const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/);
const text = z.string().max(200_000);
const textPart = z.object({ type: z.literal("text"), text });
// The one data part allowed: the browser-panel marker that keeps the untrusted gate on (browserExtension.ts WEB_TEXT_PART).
const webTextPart = z.object({ type: z.literal("data-web-text"), data: z.object({ webText: z.literal(true) }).strict() }).strict();

// ChatMessages renames a "dynamic-tool" part to `tool-<toolName>`, and ToolInvocation then picks
// the card by that name (presentPlan, runAgent, createArtifact, executeCode...). Orrery's tool names
// start lowercase; a CLI's own tools (Read, Bash, WebFetch) start uppercase, or are `mcp__server__tool`.
// So only those two shapes are accepted and a bridge part can never take the place of an Orrery card.
const toolName = z.string().regex(/^(mcp__[A-Za-z0-9_-]{1,100}|[A-Z][A-Za-z0-9]{0,40})$/);

const dynamicToolPart = z.object({
  type: z.literal("dynamic-tool"),
  toolName,
  toolCallId: z.string().min(1).max(200),
  state: z.enum([
    "input-streaming",
    "input-available",
    "approval-requested",
    "approval-responded",
    "output-available",
    "output-error",
    "output-denied",
  ]),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  errorText: z.string().max(20_000).optional(),
  approval: z
    .object({ id: z.string().min(1).max(200), approved: z.boolean().optional(), reason: z.string().max(2_000).optional() })
    .optional(),
});

const assistantPart = z.discriminatedUnion("type", [
  textPart,
  z.object({ type: z.literal("reasoning"), text }),
  z.object({ type: z.literal("step-start") }),
  dynamicToolPart,
]);

// Timings and token counts measured by the page. No cost, provider or error text: those are not the client's to say.
const ms = z.number().int().min(0).max(3_600_000);
const tok = z.number().int().min(0).max(10_000_000);
const metricsSchema = z
  .object({ latencyMs: ms, firstTokenMs: ms.optional(), promptTokens: tok.optional(), completionTokens: tok.optional(), status: z.enum(["success", "error", "aborted"]) })
  .strict()
  .refine((m) => m.firstTokenMs === undefined || m.firstTokenMs <= m.latencyMs, "firstTokenMs is past latencyMs");

export const bridgeTurnSchema = z
  .object({
    user: z.object({ id, text, parts: z.array(z.union([textPart, webTextPart])).max(50) }).strict().optional(),
    assistant: z
      .object({
        id,
        parts: z.array(assistantPart).max(1_000),
        model: z.string().max(200).refine((m) => m.startsWith(BRIDGE_MODEL_PREFIX) || isChromeAiModel(m) || BRIDGE_LOCAL_PREFIXES.some((p) => m.startsWith(p)), "must be a bridge model"),
      })
      .strict(),
    continuing: z.boolean().optional(),
    // Checked on its own below: bad numbers cost the turn its trace, never its save.
    metrics: z.unknown().optional(),
  })
  .strict()
  // A local model (Ollama, LM Studio, Gemini Nano) has no tools: a tool card in its turn is not a real one.
  .refine((t) => !isTextOnlyModel(t.assistant.model) || t.assistant.parts.every((p) => p.type !== "dynamic-tool"), {
    path: ["assistant", "parts"],
    message: "a local model turn has no tool parts",
  });

export type BridgeSaveResult =
  | { status: 200; body: { ok: true; alreadySaved: boolean } }
  | { status: 400 | 409 | 500; body: { error: string } };

export async function saveBridgeTurn(conversationId: string, raw: unknown, userId: string): Promise<BridgeSaveResult> {
  const parsed = bridgeTurnSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { status: 400, body: { error: `Invalid bridge turn: ${issue.path.join(".") || "body"}: ${issue.message}` } };
  }
  const { user, assistant, continuing } = parsed.data;
  const metrics = metricsSchema.safeParse(parsed.data.metrics);
  const m = metrics.success ? metrics.data : undefined;

  // Message ids are global keys: a clash with another chat's row is refused, never overwritten.
  const ids = [assistant.id, ...(user ? [user.id] : [])];
  const existing = await prisma.message.findMany({
    where: { id: { in: ids } },
    select: { id: true, conversationId: true, role: true },
  });
  const byId = new Map(existing.map((m) => [m.id, m]));
  const clash = (mid: string, role: string) => {
    const m = byId.get(mid);
    return !!m && (m.conversationId !== conversationId || m.role !== role);
  };
  if (clash(assistant.id, "assistant") || (user && clash(user.id, "user"))) {
    return { status: 409, body: { error: "A message with that id already exists" } };
  }
  // Same ids again (a retry): already saved. Only `continuing` rewrites the reply.
  if (byId.has(assistant.id) && !continuing) return { status: 200, body: { ok: true, alreadySaved: true } };

  try {
    if (user) await saveUserMessage({ conversationId, id: user.id, text: user.text, parts: user.parts });
  } catch (e) {
    console.error("[bridge-save] user message not saved:", e instanceof Error ? e.message : "error");
    return { status: 500, body: { error: "Failed to save message" } };
  }

  // Open approval cards are stored denied, so nothing can be answered (and run) from a saved turn.
  const parts = denyOpenApprovals(assistant.parts);
  const saved = await safePersistAssistantMessage(
    { steps: [] },
    {
      conversationId,
      model: assistant.model,
      messageId: assistant.id,
      updateExisting: !!continuing,
      overrideParts: parts,
    },
  );
  if (!saved) return { status: 500, body: { error: "Failed to save message" } };
  // No server-side model call for a local turn: a deterministic title so the chat never stays "New Chat".
  await applyFallbackTitle(conversationId).catch(() => null);
  // A network retry of a `continuing` save resends the same metrics: the trace is already there.
  const repeat =
    m && continuing && byId.has(assistant.id)
      ? (await prisma.messageEval.findUnique({ where: { messageId: assistant.id }, select: { trace: { select: { latencyMs: true, firstTokenMs: true } } } }).catch(() => null))?.trace
      : null;
  if (m && !(repeat && repeat.latencyMs === m.latencyMs && repeat.firstTokenMs === (m.firstTokenMs ?? null))) {
    const calls = parts.flatMap((p) => (p.type === "dynamic-tool" ? [p] : []));
    const traceId = await recordTrace({
      conversationId,
      userId,
      model: assistant.model,
      provider: "bridge",
      promptTokens: m.promptTokens ?? 0,
      completionTokens: m.completionTokens ?? 0,
      latencyMs: m.latencyMs,
      firstTokenMs: m.firstTokenMs ?? null,
      steps: parts.filter((p) => p.type === "step-start").length,
      finishReason: m.status === "success" ? "stop" : m.status === "aborted" ? "abort" : "error",
      status: m.status,
      inputChars: user?.text.length,
      outputChars: parts.reduce((n, p) => n + (p.type === "text" ? p.text.length : 0), 0),
      toolCalls: calls.map((c) => ({ toolName: c.toolName, input: c.input, output: c.output ?? c.errorText, ok: c.state !== "output-error" })),
    });
    if (await recordMessageEval({ messageId: assistant.id, conversationId, traceId, parts, status: m.status })) {
      afterResponse(() => labelMessageEval(assistant.id, userId));
    }
  }
  return { status: 200, body: { ok: true, alreadySaved: false } };
}
