import { NextRequest, NextResponse } from "next/server";
import { callAppTool, getApp } from "@/lib/apps/registry";
import { withUser } from "@/lib/apps/http";
import { verifyFillSig } from "@/lib/apps/refreshSig";
import { isAppId } from "@/lib/generativeUi/appData";
import { cleanSuggestText, FILL_TIMEOUT_MS, suggestRateLimited } from "@/lib/apps/suggest";

const MAX_ARGS_BYTES = 2048;
const MAX_VARIABLES = 10;
const MAX_VALUE = 8000;
const VAR_NAME = /^[A-Za-z0-9_ -]{1,64}$/;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * `POST { appId, tool, args, variables, sig }` -> `{ text }`. `{tool, args}` must carry the signature the suggest route
 * gave it (so the client cannot pick a tool or args), the app must be approved and still declare `suggest`, and the
 * tool must be one of its cached read-only tools whatever the app's permission. The text is never sent anywhere: the
 * browser inserts it into the composer.
 */
export async function POST(req: NextRequest) {
  return withUser(async ({ userId, email }) => {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const { appId, tool, args = {}, variables = {}, sig } = body ?? {};
    if (!isAppId(appId) || typeof tool !== "string" || !tool || !isObject(args) || !isObject(variables)) return bad("Bad request");
    if (Buffer.byteLength(JSON.stringify(args)) > MAX_ARGS_BYTES) return bad("Arguments are too large");
    const vars = Object.entries(variables);
    if (vars.length > MAX_VARIABLES || vars.some(([k, v]) => !VAR_NAME.test(k) || typeof v !== "string" || v.length > MAX_VALUE)) return bad("Bad variables");
    if (suggestRateLimited(userId)) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "5" } });
    if (!verifyFillSig(userId, appId, { tool, args }, sig)) return bad("This prompt was not offered by the app");

    const app = await getApp(userId, appId);
    if (!app?.suggest) return bad("Not found", 404);
    if (!app.tools.some((t) => t.name === tool && t.readOnly === true)) return bad("Not a read-only tool of this app");

    const failed = () => bad(`Couldn't get the prompt from ${app.name.slice(0, 60)}. Try again.`, 422);
    try {
      const r = await callAppTool(userId, email, appId, tool, { ...args, variables }, { signal: req.signal, timeoutMs: FILL_TIMEOUT_MS, suggest: true });
      if (r.isError) return failed();
      return NextResponse.json({ text: cleanSuggestText(r.text) }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return failed();
    }
  });
}
