/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    dataTable: { findFirst: vi.fn() },
    dataTableRow: { count: vi.fn(async () => 0), create: vi.fn(), findFirst: vi.fn(), update: vi.fn(), deleteMany: vi.fn(async () => ({ count: 1 })) },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1"), UnauthorizedError: class extends Error {} }));

import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { POST, DELETE } from "@/app/api/tables/[id]/rows/route";
import { PATCH } from "@/app/api/tables/[id]/rows/[rowId]/route";
import { MAX_CELL_CHARS, MAX_TABLE_ROWS } from "@/lib/workflows/tables";

const db = prisma as any;
const COLUMNS = JSON.stringify([
  { key: "item", label: "Item", type: "text" },
  { key: "amount", label: "Amount", type: "number" },
]);
const json = (method: string, body: unknown) => new NextRequest("http://x/api/tables/t1/rows", { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const post = (body: unknown) => POST(json("POST", body), { params: Promise.resolve({ id: "t1" }) });
const patch = (body: unknown) => PATCH(json("PATCH", body), { params: Promise.resolve({ id: "t1", rowId: "r1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  // loadTable asks for { id, userId }: a table that is not u1's comes back null, like a real query would.
  db.dataTable.findFirst.mockImplementation(async ({ where }: any) => (where.userId === "u1" ? { id: "t1", userId: "u1", name: "T", columns: COLUMNS, statuses: '["new","paid"]' } : null));
  db.dataTableRow.count.mockResolvedValue(0);
  db.dataTableRow.create.mockImplementation(async ({ data }: any) => ({ id: "r1", key: null, createdAt: "c", updatedAt: "u", ...data }));
  db.dataTableRow.findFirst.mockResolvedValue({ id: "r1", tableId: "t1", status: "new", data: '{"item":"Tea","amount":3}' });
  db.dataTableRow.update.mockImplementation(async ({ data }: any) => ({ id: "r1", key: null, status: "new", createdAt: "c", updatedAt: "u", ...data }));
});

describe("POST /api/tables/[id]/rows", () => {
  it("creates a row with no key, the first status and only the cells given", async () => {
    expect((await post({ data: { item: "Tea", amount: "4.5" } })).status).toBe(201);
    const create = db.dataTableRow.create.mock.calls[0][0].data;
    expect(create).toMatchObject({ tableId: "t1", status: "new" });
    expect(JSON.parse(create.data)).toEqual({ item: "Tea", amount: 4.5 });
    expect(create).not.toHaveProperty("key");
  });
  it("leaves empty cells out and accepts a blank row", async () => {
    const res = await post({ data: { item: "" } });
    expect(res.status).toBe(201);
    expect(JSON.parse(db.dataTableRow.create.mock.calls[0][0].data.data)).toEqual({});
  });
  it("rejects a table that is not the user's", async () => {
    db.dataTable.findFirst.mockResolvedValue(null);
    expect((await post({})).status).toBe(404);
    expect(db.dataTableRow.create).not.toHaveBeenCalled();
  });
  it("rejects unknown columns, bad numbers, long text, unknown statuses and a full table", async () => {
    expect((await post({ data: { nope: "x" } })).status).toBe(400);
    expect((await post({ data: { amount: "abc" } })).status).toBe(400);
    expect((await post({ data: { item: "x".repeat(MAX_CELL_CHARS + 1) } })).status).toBe(400);
    expect((await post({ status: "bogus" })).status).toBe(400);
    db.dataTableRow.count.mockResolvedValue(MAX_TABLE_ROWS);
    expect((await post({})).status).toBe(409);
    expect(db.dataTableRow.create).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/tables/[id]/rows/[rowId]", () => {
  it("merges the cells given and clears an empty one", async () => {
    const res = await patch({ data: { amount: "9", item: "" } });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ amount: 9 });
    expect(JSON.parse(db.dataTableRow.update.mock.calls[0][0].data.data)).toEqual({ amount: 9 });
  });
  it("404s for another user's table or a row of another table, and 400s on bad cells", async () => {
    db.dataTableRow.findFirst.mockResolvedValue(null);
    expect((await patch({ data: { item: "x" } })).status).toBe(404);
    expect(db.dataTableRow.findFirst.mock.calls[0][0].where).toEqual({ id: "r1", tableId: "t1" });
    db.dataTable.findFirst.mockResolvedValue(null);
    expect((await patch({ data: { item: "x" } })).status).toBe(404);
    expect(db.dataTableRow.update).not.toHaveBeenCalled();
    db.dataTable.findFirst.mockImplementation(async () => ({ id: "t1", userId: "u1", name: "T", columns: COLUMNS, statuses: '["new"]' }));
    db.dataTableRow.findFirst.mockResolvedValue({ id: "r1", data: "{}" });
    expect((await patch({ data: { amount: "x" } })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
  });
});

describe("DELETE /api/tables/[id]/rows (one row)", () => {
  it("deletes inside the user's table only", async () => {
    const res = await DELETE(json("DELETE", { ids: ["r1"] }), { params: Promise.resolve({ id: "t1" }) });
    expect(res.status).toBe(200);
    expect(db.dataTableRow.deleteMany.mock.calls[0][0].where).toEqual({ tableId: "t1", id: { in: ["r1"] } });
    db.dataTable.findFirst.mockResolvedValue(null);
    expect((await DELETE(json("DELETE", { ids: ["r1"] }), { params: Promise.resolve({ id: "t1" }) })).status).toBe(404);
  });
});
