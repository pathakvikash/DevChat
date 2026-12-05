import { after, NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/workflows/http";
import { advanceTeamRun, startTeamRun } from "@/lib/teams/runner";

// The run keeps going in after(), so this is its time limit on a serverless host. Ignored by `next start`.
// On Vercel the loop yields at 150 s and the run view's poll picks it up again.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/** Starts a run of the team. 202 with the run id; the lead plans and the workers go on in the background. */
export async function POST(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    const r = await startTeamRun(userId, id);
    if (!r.ok) return NextResponse.json({ error: r.error, ...(r.runId ? { runId: r.runId } : {}) }, { status: r.status });
    after(() => advanceTeamRun(r.runId));
    return NextResponse.json({ runId: r.runId }, { status: 202 });
  });
}
