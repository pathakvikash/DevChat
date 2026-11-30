/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

// An in-memory DataTable / DataTableRow (as in dataTable.test.ts): the calls the table card makes.
let table: any;
const lazy = <T,>(run: () => T) => ({ then: (ok: (v: T) => unknown, bad: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad) });
const rows = new Map<string, any>();
let seq = 0;
vi.mock("@/lib/db", () => ({
  prisma: {
    dataTable: {
      findFirst: vi.fn(async ({ where }: any) => (table && table.id === where.id && (where.userId === undefined || table.userId === where.userId) ? table : null)),
      update: vi.fn(async ({ data }: any) => Object.assign(table, data)),
    },
    dataTableRow: {
      findMany: vi.fn(async ({ where }: any) => [...rows.values()].filter((r) => r.tableId === where.tableId && where.key.in.includes(r.key))),
      count: vi.fn(async ({ where }: any) => [...rows.values()].filter((r) => r.tableId === where.tableId).length),
      create: vi.fn(({ data }: any) => lazy(() => { const row = { id: `row${++seq}`, ...data }; rows.set(row.id, row); return row; })),
      update: vi.fn(({ where, data }: any) => lazy(() => Object.assign(rows.get(where.id), data))),
    },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));

import { tableCard } from "@/lib/workflows/cards/table";
import type { CardCtx } from "@/lib/workflows/cards";

const ctx = (config: Record<string, unknown>, nodes: Record<string, unknown>): CardCtx => ({
  userId: "u1",
  workflowId: "wf",
  node: { id: "save", type: "table", fromIds: [], config, ui: { label: "Save", position: { x: 0, y: 0 } } },
  config: { tableId: "t1", action: "upsert", keyField: "id", fields: [], status: "", ...config },
  tctx: { nodes, vars: {}, run: { id: "r", date: "2026-11-30", startedAt: "" }, workflow: { name: "WF" } },
  defaultModel: "m",
  signal: new AbortController().signal,
});
const byKey = (key: string) => [...rows.values()].find((r) => r.key === key);

beforeEach(() => {
  rows.clear();
  seq = 0;
  table = { id: "t1", userId: "u1", name: "GTM outreach", columns: "[]", statuses: '["new","sent"]' };
});

describe("the contacts key", () => {
  const map = [
    { column: "id", value: "{{item.domain}}:{{item.firstName}}-{{item.lastName}}" },
    { column: "firstName", value: "{{item.firstName}}" },
  ];
  it("comes only from the mapped column: a stray `id` on the item cannot upsert onto another row", async () => {
    rows.set("victim", { id: "victim", tableId: "t1", key: "other-row", status: "sent", data: JSON.stringify({ firstName: "Victim" }) });
    const items = [{ id: "other-row", domain: "a.in", firstName: "Asha", lastName: "R" }];
    await tableCard.run(ctx({ list: "{{c.items}}", fields: map }, { c: { items } }));
    expect(byKey("other-row").data).toBe(JSON.stringify({ firstName: "Victim" }));
    expect(byKey("a.in:Asha-R")).toBeTruthy();
  });
});

describe("{{run.today}}", () => {
  it("is the UTC day at save time, not the day the run started", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T00:30:00.000Z"));
      const c = ctx({ list: "{{c.items}}", keyField: "id", fields: [{ column: "id", value: "{{item.id}}" }, { column: "draftedAt", value: "{{run.today}}" }] }, { c: { items: [{ id: "x" }] } });
      c.tctx.run.date = "2026-11-30"; // the run started the day before
      await tableCard.run(c);
      expect(JSON.parse(byKey("x").data).draftedAt).toBe("2026-12-01");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a re-run upsert", () => {
  it("keeps the row's status and lastSentAt", async () => {
    const first = [{ id: "a.in:Asha-R", firstName: "Asha" }];
    await tableCard.run(ctx({ list: "{{c.items}}" }, { c: { items: first } }));
    Object.assign(byKey("a.in:Asha-R"), { status: "sent", data: JSON.stringify({ id: "a.in:Asha-R", firstName: "Asha", lastSentAt: "2026-11-20", touch: 1 }) });
    await tableCard.run(ctx({ list: "{{c.items}}" }, { c: { items: [{ id: "a.in:Asha-R", firstName: "Asha B" }] } }));
    const row = byKey("a.in:Asha-R");
    expect(row.status).toBe("sent");
    expect(JSON.parse(row.data)).toMatchObject({ firstName: "Asha B", lastSentAt: "2026-11-20", touch: 1 });
  });
});
