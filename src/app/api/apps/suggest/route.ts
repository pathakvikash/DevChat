import { NextRequest, NextResponse } from "next/server";
import { callAppTool, isTimeout, listApps } from "@/lib/apps/registry";
import { withUser } from "@/lib/apps/http";
import { suggestionsSchema } from "@/lib/apps/types";
import { fillSig } from "@/lib/apps/refreshSig";
import { cleanSuggestText, SUGGEST_MAX_QUERY, SUGGEST_PER_APP, SUGGEST_TIMEOUT_MS, SUGGEST_TOTAL, suggestRateLimited } from "@/lib/apps/suggest";

/**
 * `GET ?q=` Composer suggestions from every approved app that declares `suggest`. Only `q` (the popover's own search
 * text, never the composer draft) goes to the apps. Each `fill` comes back signed with its declared variable names, so
 * the fill route only runs a `{tool, args}` an app really offered; without AUTH_SECRET nothing can be signed and fill
 * items are left out. A failed app gets `error: "timeout" | "unavailable"`, never its own error text.
 */
export async function GET(req: NextRequest) {
  return withUser(async ({ userId, email }) => {
    const q = req.nextUrl.searchParams.get("q") ?? "";
    if (q.length > SUGGEST_MAX_QUERY) return NextResponse.json({ error: "Search is too long" }, { status: 400 });
    if (suggestRateLimited(userId)) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "5" } });

    const apps = (await listApps(userId)).filter((a) => a.suggest && q.length >= a.suggest.minChars);
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(SUGGEST_TIMEOUT_MS)]);
    const settled = await Promise.allSettled(
      apps.map((a) => callAppTool(userId, email, a.id, a.suggest!.tool, { query: q, limit: SUGGEST_PER_APP }, { signal, timeoutMs: SUGGEST_TIMEOUT_MS, suggest: true })),
    );

    let room = SUGGEST_TOTAL;
    const groups = apps.map((a, i) => {
      const base = { appId: a.id, appName: a.name, label: a.suggest!.label };
      const s = settled[i];
      if (s.status === "rejected") return { ...base, items: [], error: isTimeout(s.reason) || signal.aborted ? "timeout" : "unavailable" };
      const parsed = s.value.isError ? null : suggestionsSchema.safeParse(s.value.raw);
      if (!parsed?.success) return { ...base, items: [], error: "unavailable" };
      const items = parsed.data.items
        .flatMap((it): Record<string, unknown>[] => {
          const shown = { ...(it.id ? { id: it.id } : {}), title: cleanSuggestText(it.title), ...(it.subtitle ? { subtitle: cleanSuggestText(it.subtitle) } : {}) };
          if (!it.fill) return [{ ...shown, insert: cleanSuggestText(it.insert!) }];
          const variables = it.variables ?? [];
          const sig = fillSig(userId, a.id, { ...it.fill, variables });
          return sig ? [{ ...shown, ...(variables.length ? { variables } : {}), fill: it.fill, sig }] : [];
        })
        .slice(0, Math.min(SUGGEST_PER_APP, room));
      room -= items.length;
      return { ...base, items };
    });
    return NextResponse.json({ groups }, { headers: { "Cache-Control": "no-store" } });
  });
}
