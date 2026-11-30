/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: { dataTable: { findFirst: vi.fn() }, dataTableRow: { findMany: vi.fn(async () => []) } },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1"), UnauthorizedError: class extends Error {} }));

import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { GET } from "@/app/api/tables/[id]/rows/route";

const db = prisma as any;
const get = (query: string) => GET(new NextRequest(`http://x/api/tables/t1/rows?${query}`), { params: Promise.resolve({ id: "t1" }) });

beforeEach(() => {
  db.dataTableRow.findMany.mockClear();
  db.dataTable.findFirst.mockResolvedValue({ id: "t1", userId: "u1", name: "T", columns: "[]", statuses: '["drafted"]' });
});

describe("GET /api/tables/[id]/rows?id=", () => {
  it("filters by the listed row ids in the user's table, with the status filter", async () => {
    await get("status=drafted&id=a&id=b");
    const where = db.dataTableRow.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ tableId: "t1", status: "drafted", id: { in: ["a", "b"] } });
    expect(db.dataTable.findFirst.mock.calls[0][0].where).toEqual({ id: "t1", userId: "u1" });
  });
  it("has no id filter without ids, and 404s for a table that is not the user's", async () => {
    await get("status=drafted");
    expect(db.dataTableRow.findMany.mock.calls[0][0].where).not.toHaveProperty("id");
    db.dataTable.findFirst.mockResolvedValue(null);
    expect((await get("id=a")).status).toBe(404);
  });
});
