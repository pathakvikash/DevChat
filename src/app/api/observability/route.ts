import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId } from "@/lib/auth";
import { EVAL_SAMPLE, summarizeEvals } from "@/lib/messageEval";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const userId = await requireUserId();
    const url = new URL(req.url);
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "50", 10) || 50, 200);

    // Averages are over successful requests only: an error row has no tokens, a bridge row may have no usage.
    const successAvg = { latencyMs: true, firstTokenMs: true, totalTokens: true, cost: true } as const;
    const [total, recent, byModel, byStatus, okByModel, evalRows] = await Promise.all([
      prisma.trace.count({ where: { userId } }),
      prisma.trace.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: limit,
        include: { toolCalls: { orderBy: { createdAt: "asc" } } },
      }),
      prisma.trace.groupBy({
        where: { userId },
        by: ["model"],
        _count: { _all: true },
        _sum: { promptTokens: true, completionTokens: true, totalTokens: true, cost: true, latencyMs: true },
      }),
      prisma.trace.groupBy({
        where: { userId },
        by: ["status"],
        _count: { _all: true },
      }),
      prisma.trace.groupBy({ where: { userId, status: "success" }, by: ["model"], _avg: successAvg }),
      prisma.messageEval.findMany({
        where: { trace: { userId } },
        orderBy: { createdAt: "desc" },
        take: EVAL_SAMPLE,
        select: {
          useCase: true,
          difficulty: true,
          completed: true,
          issueType: true,
          correctnessScore: true,
          labelModel: true,
          trace: { select: { model: true, latencyMs: true, status: true } },
          message: { select: { feedback: { select: { rating: true } } } },
        },
      }),
    ]);
    const okAvg = new Map((okByModel as { model: string; _avg: { latencyMs: number | null; totalTokens: number | null; cost: number | null } }[]).map((m) => [m.model, m._avg]));

    // Roll totals across all traces (not just the page) for the header cards.
    const agg = await prisma.trace.aggregate({
      where: { userId },
      _sum: {
        promptTokens: true,
        completionTokens: true,
        totalTokens: true,
        cost: true,
        latencyMs: true,
      },
      _count: { _all: true },
    });
    const okAgg = await prisma.trace.aggregate({ where: { userId, status: "success" }, _avg: successAvg });

    const statusCounts = Object.fromEntries(
      (byStatus as { status: string; _count: { _all: number } }[]).map((s) => [s.status, s._count._all]),
    );

    return NextResponse.json({
      total,
      summary: {
        requests: agg._count._all,
        promptTokens: agg._sum.promptTokens ?? 0,
        completionTokens: agg._sum.completionTokens ?? 0,
        totalTokens: agg._sum.totalTokens ?? 0,
        cost: agg._sum.cost ?? null,
        avgLatencyMs: okAgg._avg.latencyMs ?? null,
        avgFirstTokenMs: okAgg._avg.firstTokenMs ?? null,
        avgTotalTokens: okAgg._avg.totalTokens ?? null,
        avgCost: okAgg._avg.cost ?? null,
        statusCounts,
      },
      agent: summarizeEvals(evalRows),
      byModel: (byModel as any[]).map((m) => ({
        model: m.model,
        requests: m._count._all,
        promptTokens: m._sum.promptTokens ?? 0,
        completionTokens: m._sum.completionTokens ?? 0,
        totalTokens: m._sum.totalTokens ?? 0,
        cost: m._sum.cost ?? null,
        avgLatencyMs: okAvg.get(m.model)?.latencyMs ?? null,
        avgTotalTokens: okAvg.get(m.model)?.totalTokens ?? null,
        avgCost: okAvg.get(m.model)?.cost ?? null,
      })),
      traces: recent.map((t) => ({
        id: t.id,
        conversationId: t.conversationId,
        model: t.model,
        provider: t.provider,
        promptTokens: t.promptTokens,
        completionTokens: t.completionTokens,
        totalTokens: t.totalTokens,
        cost: t.cost,
        latencyMs: t.latencyMs,
        firstTokenMs: t.firstTokenMs,
        steps: t.steps,
        finishReason: t.finishReason,
        status: t.status,
        errorMsg: t.errorMsg,
        inputChars: t.inputChars,
        outputChars: t.outputChars,
        createdAt: t.createdAt,
        toolCalls: (t.toolCalls as any[]).map((tc) => ({
          id: tc.id,
          toolName: tc.toolName,
          input: tc.input,
          output: tc.output,
          ok: tc.ok,
          latencyMs: tc.latencyMs,
        })),
      })),
    });
  } catch (e) {
    console.error("[observability] GET failed:", e);
    return NextResponse.json({ error: "Failed to load observability data" }, { status: 500 });
  }
}
