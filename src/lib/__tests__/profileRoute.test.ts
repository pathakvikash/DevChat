import { beforeEach, describe, expect, it, vi } from "vitest";

// The real route; only the database and auth are mocked.
const h = vi.hoisted(() => ({ rows: {} as Record<string, string> }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1"), UnauthorizedError: class extends Error {} }));
vi.mock("@/lib/settings", () => ({ getSettingsKeys: vi.fn(async () => h.rows) }));

import { GET } from "@/app/api/profile/route";

beforeEach(() => {
  h.rows = {};
});

describe("GET /api/profile", () => {
  it("returns only the profile fields and needs the first run for a user with no setup and no chats", async () => {
    h.rows = { profileName: "Ada", useCases: '["coding"]', answerStyle: "x", openaiApiKey: "SECRET" };
    const body = await (await GET()).json();
    expect(body).toEqual({ profileName: "Ada", useCases: '["coding"]', needsFirstRun: true });
  });

  it("does not need chats to decide whether setup is complete", async () => {
    h.rows = { onboardedAt: "2026-12-02T00:00:00.000Z" };
    expect((await (await GET()).json()).needsFirstRun).toBe(false);
  });
});
