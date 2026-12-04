import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";
import { prisma } from "@/lib/db";
import { resolveModel } from "@/lib/llm";
import { temperatureFor } from "@/lib/reasoning";
import { getConversationOrNull } from "@/lib/api/conversations";
import { requireUserId } from "@/lib/auth";
import { isSanityMode } from "@/lib/sanityMode";
import { applyFallbackTitle, sanitizeTitle } from "@/lib/chat/conversationTitle";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await requireUserId();
    const { id } = await params;

    const conversation = await getConversationOrNull(id, userId);

    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const messages = await prisma.message.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: "asc" },
      take: 3,
      select: { role: true, content: true },
    });

    if (messages.length === 0) {
      return NextResponse.json({ title: "New Chat" });
    }

    if (isSanityMode()) {
      const firstMessage = messages.find((message) => message.role === "user")?.content;
      const title = firstMessage?.trim().split(/\s+/).slice(0, 4).join(" ") || "New Chat";

      await prisma.conversation.update({
        where: { id },
        data: { title },
      });

      return NextResponse.json({ title });
    }

    // Conversation's own model first, then any model this user can reach.
    let resolved;
    try {
      resolved = await resolveModel(conversation.model, userId);
    } catch {
      console.warn("[generate-title] No models available for title generation");
      return NextResponse.json({ title: (await applyFallbackTitle(id)) ?? "New Chat" });
    }
    const isOllama = resolved.id.startsWith("ollama/");

    const prompt = messages
      .map((m) => `${m.role === "user" ? "Human" : "Assistant"}: ${m.content}`)
      .join("\n\n");

    let title = "";
    try {
      const result = await generateText({
        model: resolved.model,
        system: "Generate a very short title (max 6 words, no quotes, no punctuation at end) for this conversation based on its beginning. Reply with ONLY the title.",
        prompt,
        ...temperatureFor(resolved.id, 0.5),
        abortSignal: AbortSignal.timeout(60_000), // a CLI model has no Stop button here
        ...(isOllama ? { providerOptions: { ollama: { options: { num_predict: 20, temperature: 0.5 } } } } : {}),
      });
      title = sanitizeTitle(result.text);
    } catch (e) {
      console.warn("[generate-title] model failed, using fallback:", e instanceof Error ? e.message : "error");
    }

    // Empty, junk or a failed call: the first user message names the chat instead.
    if (!title) return NextResponse.json({ title: (await applyFallbackTitle(id)) ?? "New Chat" });

    await prisma.conversation.update({
      where: { id },
      data: { title },
    });

    return NextResponse.json({ title });
  } catch (error) {
    console.error("Failed to generate title:", error);
    const { id } = await params;
    return NextResponse.json({ title: (await applyFallbackTitle(id).catch(() => null)) ?? "New Chat" });
  }
}
