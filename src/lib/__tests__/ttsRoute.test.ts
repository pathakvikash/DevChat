import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/tts/route";

const auth = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  return { UnauthorizedError, requireUserId: vi.fn() };
});
vi.mock("@/lib/auth", () => auth);
const creds = vi.hoisted(() => ({ resolveProviderCreds: vi.fn() }));
vi.mock("@/lib/apiKeys", () => creds);
const settings = vi.hoisted(() => ({ getSettingsKeys: vi.fn() }));
vi.mock("@/lib/settings", () => settings);

const KEY = "sk-secret-key-123";
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

let n = 0;
const req = (body: unknown, signal?: AbortSignal) =>
  new NextRequest("http://localhost/api/tts", { method: "POST", body: JSON.stringify(body), signal });
const good = { provider: "openai", voice: "marin", text: "Hello." };

beforeEach(() => {
  vi.clearAllMocks();
  auth.requireUserId.mockResolvedValue(`user-${++n}`); // a fresh user per test: the limiter is per user
  settings.getSettingsKeys.mockResolvedValue({ openaiApiKey: KEY, googleApiKey: KEY });
  creds.resolveProviderCreds.mockResolvedValue({ openai: { apiKey: KEY, baseUrl: "https://api.openai.com/v1" } });
  fetchMock.mockImplementation(async () => new Response("RIFFdata", { status: 200 }));
});

describe("/api/tts", () => {
  it("401 when signed out", async () => {
    auth.requireUserId.mockRejectedValue(new auth.UnauthorizedError());
    expect((await POST(req(good))).status).toBe(401);
    expect((await GET()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("GET lists provider names only", async () => {
    const res = await GET();
    expect(await res.json()).toEqual({ providers: ["openai"] });
  });

  it("400 for an invalid request, 404 when there is no key for that provider", async () => {
    expect((await POST(req({ ...good, voice: "nope" }))).status).toBe(400);
    expect((await POST(req({ ...good, provider: "google", voice: "Kore" }))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never voices with the server's env key: no saved user key -> GET lists nothing, POST 404", async () => {
    settings.getSettingsKeys.mockResolvedValue({}); // creds still resolve (env fallback), but nothing is saved
    expect(await (await GET()).json()).toEqual({ providers: [] });
    expect((await POST(req(good))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("413 for a body over 4 KB, before any upstream call", async () => {
    expect((await POST(req({ ...good, text: "x".repeat(5000) }))).status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("429 after 90 requests in a minute", async () => {
    for (let i = 0; i < 90; i++) expect((await POST(req(good))).status).toBe(200);
    expect((await POST(req(good))).status).toBe(429);
  });

  it("streams the upstream audio, sends the documented request and req.signal, and never leaks the key", async () => {
    const ctl = new AbortController();
    const res = await POST(req(good, ctl.signal));
    expect(res.headers.get("content-type")).toBe("audio/wav");
    expect(await res.text()).toBe("RIFFdata");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/audio/speech");
    expect(JSON.parse(init.body)).toMatchObject({ model: "gpt-4o-mini-tts", voice: "marin", input: "Hello.", response_format: "wav" });
    // The signal handed upstream follows the request's: a barge-in abort reaches the provider.
    expect(init.signal.aborted).toBe(false);
    ctl.abort();
    expect(init.signal.aborted).toBe(true);

    fetchMock.mockResolvedValue(new Response(`bad ${KEY}`, { status: 401 }));
    const bad = await POST(req(good));
    expect(bad.status).toBe(502);
    expect(JSON.stringify([...bad.headers])).not.toContain(KEY);
    expect(await bad.text()).not.toContain(KEY);
  });

  it("google: unwraps the base64 audio from the Interactions reply", async () => {
    creds.resolveProviderCreds.mockResolvedValue({ google: { apiKey: KEY, baseUrl: "https://example/openai" } });
    const wav = Buffer.from("RIFF....WAVE").toString("base64");
    fetchMock.mockResolvedValue(Response.json({ steps: [{ type: "model_output", content: [{ type: "audio", data: wav }] }] }));
    const res = await POST(req({ provider: "google", voice: "Kore", text: "Hi" }));
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("RIFF....WAVE");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    // Exactly the REST example in the Google docs.
    expect(JSON.parse(init.body)).toEqual({
      model: "gemini-3.8-flash-tts",
      input: [{ type: "user_input", content: [{ type: "text", text: "Hi", annotations: [{ type: "speech_metadata", style: "warm, conversational, natural pace" }] }] }],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: "Kore" }] },
    });
    expect(init.headers["x-goog-api-key"]).toBe(KEY);
  });
});
