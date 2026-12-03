import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUserId: vi.fn(),
    findUnique: vi.fn(),
    appDeleteMany: vi.fn(),
    userDelete: vi.fn(),
    transaction: vi.fn(),
    relatedRows: [] as Array<{ userId: string }>,
  };
});

vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findUnique: h.findUnique },
    $transaction: h.transaction,
  },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: h.requireUserId, UnauthorizedError: h.UnauthorizedError }));

import { DELETE } from "@/app/api/account/route";

const previousOwnerEmails = process.env.OWNER_EMAILS;

beforeEach(() => {
  process.env.OWNER_EMAILS = "other@example.com";
  h.requireUserId.mockReset().mockResolvedValue("caller");
  h.findUnique.mockReset().mockResolvedValue({ email: "caller@example.com" });
  h.appDeleteMany.mockReset().mockResolvedValue({ count: 0 });
  h.relatedRows = [{ userId: "caller" }, { userId: "another-user" }];
  h.userDelete.mockReset().mockImplementation(async ({ where }: { where: { id: string } }) => {
    h.relatedRows = h.relatedRows.filter((row) => row.userId !== where.id);
    return { id: where.id };
  });
  h.transaction.mockReset().mockImplementation((run: (tx: unknown) => Promise<unknown>) =>
    run({ app: { deleteMany: h.appDeleteMany }, user: { delete: h.userDelete } }),
  );
});

afterEach(() => {
  if (previousOwnerEmails === undefined) delete process.env.OWNER_EMAILS;
  else process.env.OWNER_EMAILS = previousOwnerEmails;
});

describe("DELETE /api/account", () => {
  it("cascades every Prisma relation to User", () => {
    const schema = readFileSync(path.resolve(__dirname, "../../../prisma/schema.prisma"), "utf8");
    const userRelations = [...schema.matchAll(/^\s+\w+\s+User\??\s+@relation\(([^)\n]*)\)/gm)];
    expect(userRelations).toHaveLength(12);
    expect(userRelations.every(([, options]) => /onDelete:\s*Cascade/.test(options))).toBe(true);
  });

  it("returns 401 when signed out", async () => {
    h.requireUserId.mockRejectedValue(new h.UnauthorizedError());
    const response = await DELETE();
    expect(response.status).toBe(401);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("deletes only the signed-in user and cascades that user's related rows", async () => {
    const response = await DELETE();
    expect(response.status).toBe(200);
    expect(h.userDelete).toHaveBeenCalledWith({ where: { id: "caller" } });
    expect(h.relatedRows).toEqual([{ userId: "another-user" }]);
    expect(h.appDeleteMany).not.toHaveBeenCalled();
  });

  it("also removes apps registered by a caller whose email is in OWNER_EMAILS", async () => {
    process.env.OWNER_EMAILS = " CALLER@example.com ";
    h.appDeleteMany.mockResolvedValue({ count: 2 });
    const response = await DELETE();
    expect(response.status).toBe(200);
    expect(h.appDeleteMany).toHaveBeenCalledWith({ where: { createdBy: "caller" } });
    expect(h.userDelete).toHaveBeenCalledWith({ where: { id: "caller" } });
  });
});
