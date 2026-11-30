import { beforeEach, describe, expect, it, vi } from "vitest";

const models = vi.hoisted(() => ({ list: [] as { id: string; supportsTools?: boolean }[], saved: null as string | null }));
const keys = vi.hoisted(() => ({
  unreadable: [] as string[],
  creds: { ollama: {}, anthropic: {}, openrouter: {}, openai: {} } as Record<string, object>,
}));
vi.mock("@/lib/apiKeys", () => ({
  resolveProviderCreds: vi.fn(async (_u: string, unreadable?: string[]) => {
    unreadable?.push(...keys.unreadable);
    return keys.creds;
  }),
}));
vi.mock("@/lib/hostAccess", () => ({ canUseHostTools: vi.fn(async () => false) }));
vi.mock("@/lib/settings", () => ({
  getSettingsKey: vi.fn(async () => models.saved),
  SettingsDecryptError: class SettingsDecryptError extends Error {
    status = 409;
  },
}));
vi.mock("@/lib/models", () => ({ listModels: vi.fn(async () => ({ models: models.list, status: [] })), initializeOllamaModels: vi.fn() }));

import { resolveModelCandidates } from "@/lib/chat/resolveModelCandidates";
import { SettingsDecryptError } from "@/lib/settings";
import { PROVIDERS } from "@/lib/providers";

const run = (requestedModel?: string, fallbackModel?: string, autoPicked?: boolean) => resolveModelCandidates({ requestedModel, fallbackModel, userId: "u", autoPicked });
const HAIKU_OR = "openrouter/anthropic/claude-haiku-5.5";

describe("resolveModelCandidates default model", () => {
  beforeEach(() => { models.saved = null; });

  it("uses the same order as a new chat: Haiku 5.5 over a local model", async () => {
    models.list = [{ id: "ollama/llama", supportsTools: true }, { id: "anthropic/claude-haiku-5-5" }];
    const r = await run();
    expect(r.ok && r.model).toBe("anthropic/claude-haiku-5-5");
  });

  it("with no model asked for, the candidates are the top three, so a rejected first falls to the second", async () => {
    models.list = [{ id: "openai/gpt-x" }, { id: "openrouter/a/b:free", supportsTools: true }, { id: HAIKU_OR }, { id: "ollama/l" }];
    const r = await run(undefined, "openai/fb");
    expect(r.ok && r.candidateModels).toEqual(["ollama/l", HAIKU_OR, "openrouter/a/b:free", "openai/fb"]);
  });

  it("an auto-picked model keeps the named defaults as fallbacks, after it and before the conversation fallback", async () => {
    models.list = [{ id: "openai/gpt-x" }, { id: "openrouter/a/b:free", supportsTools: true }, { id: HAIKU_OR }, { id: "ollama/l" }];
    const r = await run("openrouter/x/y:free", "openai/fb", true);
    // Named rungs only, and no local one: a cloud model never silently becomes a local model.
    expect(r.ok && r.candidateModels).toEqual(["openrouter/x/y:free", HAIKU_OR, "openrouter/a/b:free", "openai/fb"]);
    expect(r.ok && r.autoPicked).toBe(true);
  });

  it("widening an auto-picked model never adds an unknown, local or CLI model", async () => {
    models.list = [{ id: "openai/gpt-x" }, { id: "ollama/l" }, { id: "lmstudio/q" }, { id: "claude-code/default" }];
    const r = await run("openrouter/x/y:free", undefined, true);
    expect(r.ok && r.candidateModels).toEqual(["openrouter/x/y:free"]);
    expect(r.ok && r.autoPicked).toBe(false);
  });

  it("a saved default is never widened, even when the page says it was auto-picked", async () => {
    models.list = [{ id: "openai/gpt-x" }, { id: HAIKU_OR }, { id: "ollama/l" }];
    models.saved = "openrouter/x/y:free";
    const r = await run("openrouter/x/y:free", "openai/fb", true);
    expect(r.ok && r.candidateModels).toEqual(["openrouter/x/y:free", "openai/fb"]);
    expect(r.ok && r.autoPicked).toBe(false);
  });

  it("a named model stays first, with the existing fallbacks only", async () => {
    models.list = [{ id: "anthropic/claude-haiku-5-5" }];
    const r = await run("openai/gpt-x", "openai/fb");
    expect(r.ok && r.candidateModels).toEqual(["openai/gpt-x", "openai/fb"]);
  });

  it("does not try a saved Ollama or claude-code default that the server does not list", async () => {
    models.list = [{ id: "openai/gpt-x" }];
    for (models.saved of ["ollama/llama3.2:3b", "claude-code/default"]) {
      const r = await run();
      expect(r.ok && r.candidateModels).toEqual(["openai/gpt-x"]);
    }
  });

  it("never adds an unnamed listed model as an extra candidate, but may use it as the first", async () => {
    models.list = [{ id: "openai/gpt-big" }, { id: "openai/gpt-pricey" }];
    const r = await run();
    expect(r.ok && r.candidateModels).toEqual(["openai/gpt-big"]);
  });
});

describe("resolveModelCandidates with an unreadable saved key", () => {
  it("throws SettingsDecryptError (409) when the provider has no other creds", async () => {
    keys.unreadable = [PROVIDERS.find((p) => p.id === "openai")!.settingKey];
    keys.creds = { ollama: {} };
    try {
      const err = await run("openai/gpt-x").catch((e) => e);
      expect(err).toBeInstanceOf(SettingsDecryptError);
      expect(err.status).toBe(409);
    } finally {
      keys.unreadable = [];
      keys.creds = { ollama: {}, anthropic: {}, openrouter: {}, openai: {} };
    }
  });
});
