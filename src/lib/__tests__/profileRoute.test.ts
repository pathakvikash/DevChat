import { beforeEach, describe, expect, it, vi } from "vitest";

// The real route; only the database and auth are mocked.
const h = vi.hoisted(() => ({ rows: {} as Record<string, string>, findFirst: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { conversation: { findFirst: h.findFirst } } }));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1"), UnauthorizedError: class extends Error {} }));
vi.mock("@/lib/settings", () => ({ getSettingsKeys: vi.fn(async () => h.rows) }));

import { GET } from "@/app/api/profile/route";

beforeEach(() => {
  h.rows = {};
  h.findFirst.mockReset();
});

describe("GET /api/profile", () => {
  it("returns only the profile fields and needs the first run for a user with no setup and no chats", async () => {
    h.rows = { profileName: "Ada", useCases: '["coding"]', answerStyle: "x", openaiApiKey: "SECRET" };
    h.findFirst.mockResolvedValue(null);
    const body = await (await GET()).json();
    expect(body).toEqual({ profileName: "Ada", useCases: '["coding"]', needsFirstRun: true });
  });

  it("skips the chat lookup when onboardedAt is set", async () => {
    h.rows = { onboardedAt: "2026-12-02T00:00:00.000Z" };
    expect((await (await GET()).json()).needsFirstRun).toBe(false);
    expect(h.findFirst).not.toHaveBeenCalled();
  });

  it("is not a first run once there is a chat", async () => {
    h.findFirst.mockResolvedValue({ id: "c1" });
    expect((await (await GET()).json()).needsFirstRun).toBe(false);
  });
});
