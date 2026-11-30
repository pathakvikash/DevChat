import { NextRequest, NextResponse } from "next/server";
import { callAppTool, getApp } from "@/lib/apps/registry";
import { withUser } from "@/lib/apps/http";
import { verifyFillSig } from "@/lib/apps/refreshSig";
import { SUGGEST_VAR_NAME } from "@/lib/apps/types";
import { jsonSchemaToZod } from "@/lib/chat/buildTools";
import { isAppId } from "@/lib/generativeUi/appData";
import { cleanSuggestText, FILL_ARGS_MAX_BYTES, FILL_MAX_VARIABLES, FILL_TIMEOUT_MS, FILL_VALUE_MAX, suggestRateLimited } from "@/lib/apps/suggest";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * `POST { appId, tool, args, declared, variables, sig }` -> `{ text }`. `{tool, args, declared}` must carry the
 * signature the suggest route gave it (so the client cannot pick a tool, args or variable names), every variable must be
 * a declared one, the app must be approved and still declare `suggest`, the tool must be one of its cached read-only
 * tools whatever the app's permission, and `{...args, variables}` must pass the tool's cached inputSchema. The text is
 * never sent anywhere: the browser inserts it into the composer.
 */
export async function POST(req: NextRequest) {
  return withUser(async ({ userId, email }) => {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const { appId, tool, args = {}, declared = [], variables = {}, sig } = body ?? {};
    if (!isAppId(appId) || typeof tool !== "string" || !tool || !isObject(args) || !isObject(variables)) return bad("Bad request");
    if (!Array.isArray(declared) || declared.length > FILL_MAX_VARIABLES || declared.some((d) => typeof d !== "string")) return bad("Bad request");
    if (Buffer.byteLength(JSON.stringify(args)) > FILL_ARGS_MAX_BYTES) return bad("Arguments are too large");
    const vars = Object.entries(variables);
    if (vars.length > FILL_MAX_VARIABLES || vars.some(([k, v]) => !SUGGEST_VAR_NAME.test(k) || !declared.includes(k) || typeof v !== "string" || v.length > FILL_VALUE_MAX))
      return bad("Bad variables");
    if (suggestRateLimited(userId)) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "5" } });
    if (!verifyFillSig(userId, appId, { tool, args, variables: declared as string[] }, sig)) return bad("This prompt was not offered by the app");

    const app = await getApp(userId, appId);
    if (!app?.suggest) return bad("Not found", 404);
    const spec = app.tools.find((t) => t.name === tool && t.readOnly === true);
    if (!spec) return bad("Not a read-only tool of this app");
    // User variables replace any `variables` the app put in args.
    const callArgs = { ...args, variables };
    if (!jsonSchemaToZod(spec.inputSchema).safeParse(callArgs).success) return bad("The prompt arguments do not match the tool");

    const failed = () => bad(`Couldn't get the prompt from ${app.name.slice(0, 60)}. Try again.`, 422);
    try {
      const r = await callAppTool(userId, email, appId, tool, callArgs, { signal: req.signal, timeoutMs: FILL_TIMEOUT_MS, suggest: true });
      if (r.isError) return failed();
      return NextResponse.json({ text: cleanSuggestText(r.text) }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return failed();
    }
  });
}
