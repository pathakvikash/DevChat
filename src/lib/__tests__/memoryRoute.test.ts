import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/memory/route";

vi.mock("@/lib/db", () => ({ prisma: { memory: { upsert: vi.fn().mockResolvedValue({}) } } }));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("user-1") }));
import { prisma } from "@/lib/db";

const post = (body: object) =>
  POST(new NextRequest("http://localhost/api/memory", { method: "POST", body: JSON.stringify(body) }));
const upsert = (prisma as any).memory.upsert;

describe("POST /api/memory pinned", () => {
  it("leaves pinned alone on update when the body omits it", async () => {
    await post({ key: "k", value: "v" });
    const arg = upsert.mock.calls.at(-1)[0];
    expect(arg.update).not.toHaveProperty("pinned");
    expect(arg.create.pinned).toBe(false);
  });
  it("sets pinned when the body carries a boolean", async () => {
    await post({ key: "k", value: "v", pinned: true });
    expect(upsert.mock.calls.at(-1)[0].update.pinned).toBe(true);
    await post({ key: "k", value: "v", pinned: false });
    expect(upsert.mock.calls.at(-1)[0].update.pinned).toBe(false);
  });
});
