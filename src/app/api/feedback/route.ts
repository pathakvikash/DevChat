import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId } from "@/lib/auth";

// A thumb is the strongest correctness signal and always wins over the heuristic; a failure here never fails the request.
const setFeedbackScore = (messageId: string, score: number | null) =>
  prisma.messageEval
    .updateMany({ where: { messageId }, data: { correctnessScore: score } })
    .catch((e) => console.error("[feedback] score not saved:", e instanceof Error ? e.message : e));

export async function PUT(req: NextRequest) {
  try {
    const userId = await requireUserId();
    const { messageId, rating, comment: rawComment } = await req.json();

    if (!messageId || (rating !== 1 && rating !== -1)) {
      return new Response(
        JSON.stringify({ error: "messageId and rating (1 or -1) required" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // The note is untrusted text: control characters out (newline and tab stay), trimmed, empty means none.
    let comment: string | null | undefined;
    if (rawComment !== undefined) {
      comment = typeof rawComment === "string" ? rawComment.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim() : undefined;
      if (comment === undefined || comment.length > 1000) {
        return new Response(JSON.stringify({ error: "comment must be text of at most 1000 characters" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      comment = comment || null;
    }

    const message = await prisma.message.findUnique({
      where: { id: messageId },
      select: { conversation: { select: { userId: true } } },
    });
    if (!message || message.conversation.userId !== userId) {
      return new Response(JSON.stringify({ error: "Message not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const existing = await prisma.feedback.findUnique({
      where: { messageId },
    });

    let feedback;
    if (existing) {
      if (existing.rating === rating && comment === undefined) {
        // Toggle off: same rating clicked again (a same-rating save with a comment only updates the note)
        feedback = await prisma.feedback.delete({
          where: { id: existing.id },
        });
        await setFeedbackScore(messageId, null);
        return new Response(
          JSON.stringify({ feedback: null, removed: true }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      feedback = await prisma.feedback.update({
        where: { id: existing.id },
        data: { rating, comment },
      });
    } else {
      feedback = await prisma.feedback.create({
        data: { messageId, rating, comment: comment ?? null },
      });
    }

    await setFeedbackScore(messageId, rating === 1 ? 1 : 0);

    return new Response(JSON.stringify({ feedback }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Feedback API error:", error);
    return new Response(
      JSON.stringify({ error: "Failed to save feedback" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}