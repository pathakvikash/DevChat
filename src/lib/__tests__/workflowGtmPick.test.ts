/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Rows of one table in memory: just the calls offeredRows and the Pick rows card make.
type Row = { id: string; tableId: string; status: string; data: string };
let rows: Row[] = [];
vi.mock("@/lib/db", () => ({
  prisma: {
    dataTable: { findFirst: vi.fn(async () => ({ id: "t1", userId: "u1", name: "GTM outreach", columns: "[]", statuses: '["drafted"]' })) },
    dataTableRow: {
      findMany: vi.fn(async ({ where }: any) => rows.filter((r) => r.tableId === where.tableId && where.id.in.includes(r.id) && where.status.in.includes(r.status))),
      count: vi.fn(async ({ where }: any) => rows.filter((r) => r.tableId === where.tableId && where.status.in.includes(r.status) && (!where.id || where.id.in.includes(r.id))).length),
    },
  },
}));

import { offeredRows } from "@/lib/workflows/tables";
import { pickRowsCard } from "@/lib/workflows/cards/pickRows";
import type { CardCtx } from "@/lib/workflows/cards";

const draft = (id: string): Row => ({ id, tableId: "t1", status: "drafted", data: "{}" });
beforeEach(() => {
  // "old" is a stale draft from an earlier run; "new1" and "new2" were saved by this run.
  rows = [draft("old"), draft("new1"), draft("new2")];
});

const ctx = (config: Record<string, unknown>, nodes: Record<string, unknown> = {}): CardCtx => ({
  userId: "u1",
  workflowId: "wf",
  node: { id: "approve", type: "pickRows", fromIds: [], config, ui: { label: "Approve", position: { x: 0, y: 0 } } },
  config: { statuses: "drafted", maxPick: 10, ...config },
  tctx: { nodes, vars: {}, run: { id: "r", date: "2026-11-30", startedAt: "" }, workflow: { name: "WF" } },
  defaultModel: "m",
  signal: new AbortController().signal,
});
const saved = { save_drafts: { items: [{ _rowId: "new1", status: "drafted" }, { _rowId: "new2", status: "drafted" }] } };

describe("offeredRows with `only`", () => {
  it("does not hand on a stale draft that is not in this run's list, even if it was ticked", async () => {
    const got = await offeredRows("t1", ["drafted"], ["old", "new1"], ["new1", "new2"]);
    expect(got.map((r) => r._rowId)).toEqual(["new1"]);
  });
  it("is unchanged without `only`", async () => {
    expect((await offeredRows("t1", ["drafted"], ["old", "new1"])).map((r) => r._rowId)).toEqual(["old", "new1"]);
  });
});

describe("Pick rows with onlyRows", () => {
  it("waits on this run's rows only, and says which", async () => {
    const out = await pickRowsCard.run(ctx({ tableId: "t1", onlyRows: "{{save_drafts.items}}" }, saved));
    expect(out.wait).toMatchObject({ offered: 2, onlyIds: ["new1", "new2"] });
  });
  it("offers every row with the status when onlyRows is empty", async () => {
    const out = await pickRowsCard.run(ctx({ tableId: "t1", onlyRows: "" }, saved));
    expect(out.wait).toMatchObject({ offered: 3 });
    expect(out.wait).not.toHaveProperty("onlyIds");
  });
  it("stops when the list is empty instead of offering the stale rows", async () => {
    const out = await pickRowsCard.run(ctx({ tableId: "t1", onlyRows: "{{save_drafts.items}}" }, { save_drafts: { items: [] } }));
    expect(out.wait).toBeUndefined();
    expect(out.stop).toContain("No rows to pick");
  });
});
