import { after, NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/workflows/http";
import { advanceTeamRun, resumeTeamRun } from "@/lib/teams/runner";

// Same limit as Start: the resumed run keeps going in after().
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/** Resumes a paused, failed or interrupted run. Body (optional): `{ maxTokens?, maxMinutes? }` raises the budget first. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { maxTokens?: unknown; maxMinutes?: unknown } | null;
  return withUser(async (userId) => {
    const r = await resumeTeamRun(userId, id, body && typeof body === "object" ? { maxTokens: body.maxTokens, maxMinutes: body.maxMinutes } : undefined);
    if (!r.ok) return NextResponse.json({ error: r.error, ...(r.runId ? { runId: r.runId } : {}) }, { status: r.status });
    after(() => advanceTeamRun(r.runId));
    return NextResponse.json({ runId: r.runId }, { status: 202 });
  });
}
