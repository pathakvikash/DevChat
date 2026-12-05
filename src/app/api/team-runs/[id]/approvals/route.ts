import { after, NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/workflows/http";
import { answerTeamApproval } from "@/lib/teams/approvals";
import { advanceTeamRun } from "@/lib/teams/runner";

// The answered run keeps going in after(), so this is its time limit on a serverless host.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/** `{ conversationId, approvalId, approved, allowForRun? }`: answers one approval card. A stale or repeated answer gets 409. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const b = (await req.json().catch(() => null)) as { conversationId?: unknown; approvalId?: unknown; approved?: unknown; allowForRun?: unknown } | null;
  if (typeof b?.conversationId !== "string" || typeof b.approvalId !== "string" || typeof b.approved !== "boolean") {
    return NextResponse.json({ error: "Send conversationId, approvalId and approved" }, { status: 400 });
  }
  const input = { conversationId: b.conversationId, approvalId: b.approvalId, approved: b.approved, allowForRun: b.allowForRun === true };
  return withUser(async (userId) => {
    const r = await answerTeamApproval(userId, id, input);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    after(() => advanceTeamRun(id));
    return NextResponse.json({ runId: id }, { status: 202 });
  });
}
