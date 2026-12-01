import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { BRIDGE_PROTOCOL, BRIDGE_ORIGIN, VERCEL_FOLDERS_REFUSED, HOST_TOOLS_REFUSED, isBridgeLocalModel } from "@/lib/bridge/constants";
import { bridgeDisabledReason, bridgeMetrics, blockedText, routeLocalTurn, bridgeProblemText, bridgeStatus, buildBridgeBody, buildSavePayload, routeTurn, serverHostToolsMissing } from "@/lib/bridge/client";
import { bridgeTurnSchema } from "@/lib/chat/saveBridgeTurn";
import { BRIDGE_PORT } from "@/lib/bridge/protocol";

const answer = (body: unknown, ok = true) => ({ kind: "response" as const, ok, body });

describe("bridgeStatus", () => {
  it("is unpaired without a token, whatever the probe says", () => {
    expect(bridgeStatus(false, answer({ protocol: BRIDGE_PROTOCOL, version: "1" })).status).toBe("unpaired");
  });
  it("is ready for a matching protocol with a version", () => {
    expect(bridgeStatus(true, answer({ protocol: BRIDGE_PROTOCOL, version: "0.1.0", claude: true }))).toMatchObject({ status: "ready", version: "0.1.0" });
  });
  it("is unpaired when the bridge answers without a version (it did not accept the token)", () => {
    expect(bridgeStatus(true, answer({ protocol: BRIDGE_PROTOCOL })).status).toBe("unpaired");
  });
  it("is mismatch when the protocol differs, and says which", () => {
    const h = bridgeStatus(true, answer({ protocol: BRIDGE_PROTOCOL + 1, version: "9" }));
    expect(h).toMatchObject({ status: "mismatch", protocol: BRIDGE_PROTOCOL + 1 });
    expect(bridgeProblemText("mismatch", h.protocol)).toBe(`Bridge is version ${BRIDGE_PROTOCOL + 1}, this Orrery needs ${BRIDGE_PROTOCOL}: git pull, then npm run bridge`);
  });
  it("is offline for a network error, an error status or a non-bridge body", () => {
    expect(bridgeStatus(true, { kind: "rejected", errorName: "TypeError" }).status).toBe("offline");
    expect(bridgeStatus(true, answer({ error: "x" }, false)).status).toBe("offline");
    expect(bridgeStatus(true, answer("<html>")).status).toBe("offline");
  });
  it("is blocked when the browser refused it (permission denied, Safari on https)", () => {
    expect(bridgeStatus(true, { kind: "rejected", errorName: "TypeError", permissionDenied: true }).status).toBe("blocked");
    expect(bridgeStatus(true, { kind: "rejected", errorName: "TypeError", safariOnHttps: true }).status).toBe("blocked");
    expect(bridgeStatus(true, { kind: "rejected", errorName: "NotAllowedError" }).status).toBe("blocked");
  });
  it("is no-claude (not ready) when the bridge says Claude Code is missing", () => {
    expect(bridgeStatus(true, answer({ protocol: BRIDGE_PROTOCOL, version: "0.1.0", claude: false })).status).toBe("no-claude");
    expect(bridgeProblemText("no-claude")).toBe("Claude Code is not installed on this computer (or not on PATH)");
    expect(routeTurn({ model: "claude-code/sonnet", noHostTools: true, status: "no-claude" })).toEqual({ to: "blocked", status: "no-claude" });
  });
  it("has the agreed failure texts", () => {
    expect(bridgeProblemText("offline")).toBe("Start the bridge on this computer: npm run bridge");
    expect(bridgeProblemText("blocked")).toBe("Your browser blocked access to this computer. Allow local network access for this site, or use Chrome or Firefox");
    expect(bridgeProblemText("ready")).toBeNull();
  });
});

describe("routeTurn", () => {
  const deployed = serverHostToolsMissing({ hostTools: true, reason: VERCEL_FOLDERS_REFUSED });
  it("reads the server's folder answer", () => {
    expect(deployed).toBe(true);
    expect(serverHostToolsMissing({ hostTools: false, reason: HOST_TOOLS_REFUSED })).toBe(true);
    expect(serverHostToolsMissing({ hostTools: true, reason: null })).toBe(false);
    expect(serverHostToolsMissing(null)).toBeNull();
  });
  it("goes to the bridge for a claude-code model on a deployment with the bridge ready", () => {
    expect(routeTurn({ model: "claude-code/sonnet", noHostTools: true, status: "ready" })).toEqual({ to: "bridge" });
  });
  it("never sends a claude-code model to the server while the server's answer is unknown (it would answer with another model)", () => {
    expect(routeTurn({ model: "claude-code/sonnet", noHostTools: null, status: "ready" })).toEqual({ to: "blocked", status: "ready" });
    expect(routeTurn({ model: "claude-code/sonnet", noHostTools: null, status: "offline" })).toEqual({ to: "blocked", status: "offline" });
    expect(routeTurn({ model: "mock/echo", noHostTools: null, status: "offline" })).toEqual({ to: "server" });
  });
  it("keeps the server path when Orrery runs locally or for other models", () => {
    expect(routeTurn({ model: "claude-code/sonnet", noHostTools: false, status: "ready" })).toEqual({ to: "server" });
    expect(routeTurn({ model: "mock/echo", noHostTools: true, status: "ready" })).toEqual({ to: "server" });
    expect(routeTurn({ model: "anthropic/claude-opus-5-5", noHostTools: true, status: "offline" })).toEqual({ to: "server" });
  });
  it("blocks (never falls back to another model) when the bridge is not ready", () => {
    for (const status of ["unpaired", "offline", "mismatch", "blocked"] as const) {
      expect(routeTurn({ model: "claude-code/sonnet", noHostTools: true, status })).toEqual({ to: "blocked", status });
    }
  });
});

describe("buildBridgeBody", () => {
  it("matches the daemon's /chat fields and drops what it would reject", () => {
    const body = buildBridgeBody({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }], extra: 1 } as never, { role: "compression", parts: [] }],
      conversationId: "c1",
      model: "claude-code/sonnet",
      mode: "weird",
      allowedTools: ["Edit", 5],
      folder: null,
      effort: "turbo",
      system: "",
    });
    expect(body).toEqual({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] }],
      conversationId: "c1",
      model: "claude-code/sonnet",
      mode: "chat",
      allowedTools: ["Edit"],
    });
  });
  it("sends folder, effort and system when set", () => {
    const body = buildBridgeBody({ messages: [], conversationId: "c", model: "m", mode: "ask", folder: "/a", effort: "high", system: "s" });
    expect(body).toMatchObject({ mode: "ask", folder: "/a", effort: "high", system: "s" });
  });
});

describe("buildSavePayload", () => {
  const user = { id: "u-1", role: "user", parts: [{ type: "text", text: "hello" }, { type: "file", url: "data:x" }] };
  const tool = { type: "dynamic-tool", toolName: "Edit", toolCallId: "toolu_1", state: "approval-requested", providerExecuted: true, input: { file_path: "/a" }, approval: { id: "cli-toolu_1" } };
  const assistant = {
    id: "a-1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "reasoning", text: "thinking", state: "done" },
      { type: "text", text: "Done.", state: "done" },
      tool,
      { type: "dynamic-tool", toolName: "presentPlan", toolCallId: "x", state: "input-available" }, // Orrery's own card name: dropped
      { type: "data-compressing", data: {} },
      { type: "source-url", url: "x" },
    ],
  };
  const base = { model: "claude-code/sonnet", continuing: false, savedUserIds: new Set<string>() };

  it("passes the real saveBridgeTurn schema and keeps only allowed parts", () => {
    const p = buildSavePayload({ ...base, messages: [user, assistant] })!;
    expect(bridgeTurnSchema.safeParse(p).success).toBe(true);
    expect(p.assistant.parts.map((x) => x.type)).toEqual(["step-start", "reasoning", "text", "dynamic-tool"]);
    expect(p.user).toEqual({ id: "u-1", text: "hello", parts: [{ type: "text", text: "hello" }] });
    expect(p.continuing).toBeUndefined();
  });
  it("keeps the web-text marker of the user message, and the schema accepts only that data part", () => {
    const marked = { ...user, parts: [...user.parts, { type: "data-web-text", data: { webText: true } }] };
    const p = buildSavePayload({ ...base, messages: [marked, assistant] })!;
    expect(p.user!.parts).toEqual([{ type: "text", text: "hello" }, { type: "data-web-text", data: { webText: true } }]);
    expect(bridgeTurnSchema.safeParse(p).success).toBe(true);
    const bad = { ...p, user: { ...p.user!, parts: [{ type: "data-web-text", data: { webText: true, x: 1 } }] } };
    expect(bridgeTurnSchema.safeParse(bad).success).toBe(false);
    expect(bridgeTurnSchema.safeParse({ ...p, user: { ...p.user!, parts: [{ type: "data-other", data: {} }] } }).success).toBe(false);
  });
  it("marks an approval resume as continuing and leaves out a user message that was already saved", () => {
    const p = buildSavePayload({ ...base, continuing: true, savedUserIds: new Set(["u-1"]), messages: [user, assistant] })!;
    expect(bridgeTurnSchema.safeParse(p).success).toBe(true);
    expect(p).toMatchObject({ continuing: true, assistant: { id: "a-1" } });
    expect(p.user).toBeUndefined();
  });
  it("saves nothing when the last message is not an assistant reply with a savable part", () => {
    expect(buildSavePayload({ ...base, messages: [user] })).toBeNull();
    expect(buildSavePayload({ ...base, messages: [user, { id: "a", role: "assistant", parts: [{ type: "data-x" }] }] })).toBeNull();
  });
});

describe("constants", () => {
  it("agree with the daemon", () => {
    expect(BRIDGE_PORT).toBe(47321);
    expect(BRIDGE_ORIGIN).toBe("http://127.0.0.1:47321");
  });
});

describe("routeLocalTurn", () => {
  const base = { hasToken: true, serverHasModel: false, bridgeHasModel: true, status: "ready" as const };
  it("stays on the server without a bridge token (nothing changes for non-bridge users)", () => {
    expect(routeLocalTurn({ ...base, hasToken: false })).toEqual({ to: "server" });
    expect(routeLocalTurn({ ...base, hasToken: false, serverHasModel: null, status: "offline" })).toEqual({ to: "server" });
  });
  it("stays on the server when the server lists the model itself", () => {
    expect(routeLocalTurn({ ...base, serverHasModel: true })).toEqual({ to: "server" });
    expect(routeLocalTurn({ ...base, serverHasModel: true, status: "offline" })).toEqual({ to: "server" });
  });
  it("goes to the bridge when the server lacks the model and the bridge is ready and lists it", () => {
    expect(routeLocalTurn(base)).toEqual({ to: "bridge" });
  });
  it("blocks (never the server's fallback model) when the bridge is not ready, lacks the model, or the server list is unknown", () => {
    expect(routeLocalTurn({ ...base, status: "offline" })).toEqual({ to: "blocked", status: "offline" });
    expect(routeLocalTurn({ ...base, status: "unpaired" })).toEqual({ to: "blocked", status: "unpaired" });
    const missing = routeLocalTurn({ ...base, bridgeHasModel: false });
    expect(missing).toMatchObject({ to: "blocked", why: "model-missing" });
    expect(blockedText(missing as never, null)).toMatch(/does not list this model/);
  });
  it("serves local models when the bridge has no claude CLI (no-claude), blocks other bad states", () => {
    expect(routeLocalTurn({ ...base, status: "no-claude" })).toEqual({ to: "bridge" });
    expect(routeLocalTurn({ ...base, status: "no-claude", bridgeHasModel: false })).toMatchObject({ to: "blocked", why: "model-missing" });
    expect(routeLocalTurn({ ...base, status: "mismatch" })).toMatchObject({ to: "blocked", status: "mismatch" });
  });
  it("when the server's model list cannot be read: the bridge if it lists the model, else the server as before", () => {
    expect(routeLocalTurn({ ...base, serverHasModel: null })).toEqual({ to: "bridge" });
    expect(routeLocalTurn({ ...base, serverHasModel: null, status: "no-claude" })).toEqual({ to: "bridge" });
    expect(routeLocalTurn({ ...base, serverHasModel: null, bridgeHasModel: false })).toEqual({ to: "server" });
    expect(routeLocalTurn({ ...base, serverHasModel: null, status: "offline" })).toEqual({ to: "server" });
    expect(blockedText({ to: "blocked", status: "offline" }, null)).toBe("Start the bridge on this computer: npm run bridge");
  });
  it("recognises only ollama/ and lmstudio/ ids as local", () => {
    expect(isBridgeLocalModel("ollama/a") && isBridgeLocalModel("lmstudio/b")).toBe(true);
    expect(isBridgeLocalModel("claude-code/x") || isBridgeLocalModel("ollama") || isBridgeLocalModel(null)).toBe(false);
  });
  it("buildSavePayload drops tool parts for a local model", () => {
    const messages = [{ id: "u", role: "user", parts: [{ type: "text", text: "hi" }] }, { id: "a", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "Read", toolCallId: "t", state: "output-available" }, { type: "text", text: "ok" }] }];
    const p = buildSavePayload({ messages, model: "ollama/x", continuing: false, savedUserIds: new Set() });
    expect(p?.assistant.parts).toEqual([{ type: "text", text: "ok" }]);
    expect(bridgeTurnSchema.safeParse(p).success).toBe(true);
  });
});

describe("bridgeDisabledReason", () => {
  it("with no-claude, a local entry is enabled and a claude-code entry is disabled", () => {
    expect(bridgeDisabledReason("ollama/llama3", "no-claude")).toBeNull();
    expect(bridgeDisabledReason("lmstudio/x", "no-claude")).toBeNull();
    expect(bridgeDisabledReason("claude-code/sonnet", "no-claude")).toBe("Claude Code is not installed on this computer (or not on PATH)");
  });
  it("is enabled for everything when ready, and disabled for everything when offline", () => {
    for (const id of ["claude-code/sonnet", "ollama/a", "lmstudio/b"]) {
      expect(bridgeDisabledReason(id, "ready")).toBeNull();
      expect(bridgeDisabledReason(id, "offline")).toBe("Start the bridge on this computer: npm run bridge");
    }
  });
});

describe("bridgeMetrics", () => {
  const turn = { startedAt: 1000, firstTokenAt: 1300 };
  const usage = { inputTokens: 12, outputTokens: 5 };

  it("maps timings, usage and a clean finish to success", () => {
    expect(bridgeMetrics(turn, { message: { metadata: { usage } } }, 2000)).toEqual({ latencyMs: 1000, firstTokenMs: 300, promptTokens: 12, completionTokens: 5, status: "success" });
  });
  it("maps abort and error, and leaves out what it does not have", () => {
    expect(bridgeMetrics({ startedAt: 1000 }, { isAbort: true }, 1500)).toEqual({ latencyMs: 500, status: "aborted" });
    expect(bridgeMetrics({ startedAt: 1000 }, { isError: true }, 1500).status).toBe("error");
  });
  it("keeps integers only, and stays inside what the server accepts", () => {
    const m = bridgeMetrics(turn, { message: { metadata: { usage: { inputTokens: 1.5, outputTokens: -1 } } } }, 1000 + 5_000_000);
    expect(m).toEqual({ latencyMs: 3_600_000, firstTokenMs: 300, status: "success" });
  });
  it("a disconnect counts as an error, and only a clean finish reports usage", () => {
    const message = { metadata: { usage } };
    expect(bridgeMetrics(turn, { message, isDisconnect: true }, 2000)).toEqual({ latencyMs: 1000, firstTokenMs: 300, status: "error" });
    expect(bridgeMetrics(turn, { message, isAbort: true }, 2000)).not.toHaveProperty("promptTokens");
    expect(bridgeMetrics(turn, { message, isError: true }, 2000)).not.toHaveProperty("completionTokens");
  });
  it("a payload with metrics passes the save schema", () => {
    const messages = [{ id: "u", role: "user", parts: [{ type: "text", text: "hi" }] }, { id: "a", role: "assistant", parts: [{ type: "text", text: "ok" }] }];
    const metrics = bridgeMetrics(turn, { message: { metadata: { usage } } }, 2000);
    const p = buildSavePayload({ messages, model: "claude-code/sonnet", continuing: false, savedUserIds: new Set(), metrics });
    expect(p?.metrics).toEqual(metrics);
    expect(bridgeTurnSchema.safeParse(p).success).toBe(true);
  });
});
