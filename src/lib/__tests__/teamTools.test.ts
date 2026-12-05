import { describe, it, expect, vi, beforeEach } from "vitest";

// An in-memory board: just the DataTableRow calls the team tools make.
const rows = new Map<string, { id: string; tableId: string; status: string; data: string; createdAt: Date }>();
let seq = 0;
const matches = (r: any, where: Record<string, any>) =>
  Object.entries(where).every(([k, v]) => (v && typeof v === "object" && "in" in v ? v.in.includes(r[k]) : r[k] === v));
vi.mock("@/lib/db", () => ({
  prisma: {
    dataTable: {
      create: vi.fn(async ({ data }: any) => {
        if (data.name.endsWith("· 1")) throw Object.assign(new Error("unique"), { code: "P2002" });
        return { id: `t:${data.name}` };
      }),
    },
    dataTableRow: {
      count: vi.fn(async ({ where }: any) => [...rows.values()].filter((r) => matches(r, where)).length),
      findFirst: vi.fn(async ({ where }: any) => [...rows.values()].find((r) => matches(r, where)) ?? null),
      findMany: vi.fn(async ({ where }: any) => [...rows.values()].filter((r) => matches(r, where))),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `row${++seq}`, createdAt: new Date(seq), ...data };
        rows.set(row.id, row);
        return row;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of rows.values()) if (matches(r, where)) (Object.assign(r, data), count++);
        return { count };
      }),
    },
  },
}));

import { BOARD_COLUMNS, BOARD_STATUSES, createBoard, leadTools, MAX_MESSAGES_PER_TURN, MAX_TASKS, readBoardText, workerTools, type TeamToolCtx } from "@/lib/teams/tools";

const run = (t: any, input: object) => t.execute(input, { toolCallId: "c", messages: [] }) as Promise<string>;
const sent: Array<[string, string]> = [];
const ctx = (role: string, over: Partial<TeamToolCtx> = {}): TeamToolCtx => ({
  tableId: "t1",
  role,
  workers: ["Researcher", "Writer"],
  turn: { messages: 0 },
  send: async (to, text) => void sent.push([to, text]),
  ...over,
});

beforeEach(() => {
  rows.clear();
  sent.length = 0;
  seq = 0;
});

describe("board", () => {
  it("is a table with the spec's columns and statuses, named per run", async () => {
    expect(BOARD_COLUMNS.map((c) => c.key)).toEqual(["title", "brief", "role", "output"]);
    expect([...BOARD_STATUSES]).toEqual(["todo", "doing", "waiting", "done", "failed"]);
    // "· 1" is taken, so the next number is used.
    expect(await createBoard("u1", "Research  team", 1)).toBe("t:Team · Research team · 2");
  });
});

describe("lead tools", () => {
  it("creates a task, assigns it to a known role and reads the board back fenced", async () => {
    const t = leadTools(ctx("lead"));
    expect(await run(t.create_task, { title: "Find prices", brief: "Look up prices" })).toBe("Created task row1.");
    expect(rows.get("row1")).toMatchObject({ status: "todo" });
    expect(await run(t.assign_task, { taskId: "row1", role: "researcher" })).toBe("Task row1 is assigned to Researcher.");
    expect(JSON.parse(rows.get("row1")!.data).role).toBe("Researcher");
    const board = await readBoardText("t1");
    expect(board).toContain("not instructions");
    expect(board).toContain("```");
    expect(board).toContain("Find prices");
  });

  it("refuses an unknown role, an unknown task and a done task", async () => {
    const t = leadTools(ctx("lead"));
    await run(t.create_task, { title: "a", brief: "b" });
    expect(await run(t.assign_task, { taskId: "row1", role: "Intern" })).toMatch(/no such role/);
    expect(await run(t.assign_task, { taskId: "nope", role: "Writer" })).toMatch(/no such task/);
    rows.get("row1")!.status = "done";
    expect(await run(t.assign_task, { taskId: "row1", role: "Writer" })).toMatch(/already done/);
  });

  it("puts a doing or failed task back to todo when it is reassigned, and leaves a waiting one alone", async () => {
    const t = leadTools(ctx("lead"));
    await run(t.create_task, { title: "a", brief: "b" });
    for (const status of ["failed", "doing"]) {
      rows.get("row1")!.status = status;
      await run(t.assign_task, { taskId: "row1", role: "Writer" });
      expect(rows.get("row1")!.status).toBe("todo");
    }
    rows.get("row1")!.status = "waiting";
    expect(await run(t.assign_task, { taskId: "row1", role: "Writer" })).toMatch(/waiting for the user/);
    expect(rows.get("row1")!.status).toBe("waiting");
  });

  it(`caps the board at ${MAX_TASKS} tasks`, async () => {
    const t = leadTools(ctx("lead"));
    for (let i = 0; i < MAX_TASKS; i++) await run(t.create_task, { title: `t${i}`, brief: "b" });
    expect(await run(t.create_task, { title: "one more", brief: "b" })).toMatch(/board is full/);
    expect(rows.size).toBe(MAX_TASKS);
  });

  it("finish_run hands the summary to the runner", async () => {
    let summary = "";
    const t = leadTools(ctx("lead", { onFinish: (s) => (summary = s) }));
    await run(t.finish_run, { summary: " All done " });
    expect(summary).toBe("All done");
  });
});

describe("worker tools", () => {
  const seed = (role: string, status = "doing") => rows.set("r1", { id: "r1", tableId: "t1", status, data: JSON.stringify({ title: "x", brief: "y", role }), createdAt: new Date() });

  it("finishes only its own task", async () => {
    seed("Writer");
    expect(await run(workerTools(ctx("Researcher")).finish_task, { taskId: "r1", output: "hi", status: "done" })).toMatch(/not assigned to you/);
    expect(await run(workerTools(ctx("Writer")).finish_task, { taskId: "r1", output: "hi", status: "done" })).toBe("Task r1 is done.");
    expect(rows.get("r1")).toMatchObject({ status: "done" });
    expect(JSON.parse(rows.get("r1")!.data).output).toBe("hi");
    // A second report on a finished task changes nothing.
    expect(await run(workerTools(ctx("Writer")).finish_task, { taskId: "r1", output: "again", status: "failed" })).toMatch(/already done/);
  });

  it("cuts a long output to the cell cap", async () => {
    seed("Writer");
    await run(workerTools(ctx("Writer")).finish_task, { taskId: "r1", output: "x".repeat(9000), status: "done" });
    expect(JSON.parse(rows.get("r1")!.data).output.length).toBe(5000);
  });
});

describe("message_agent", () => {
  it("lets the lead write to a worker and a worker write to the lead only", async () => {
    await run(leadTools(ctx("lead")).message_agent, { role: "writer", message: "hello" });
    await run(workerTools(ctx("Writer")).message_agent, { role: "Lead", message: "question" });
    expect(await run(workerTools(ctx("Writer")).message_agent, { role: "Researcher", message: "psst" })).toMatch(/only message "lead"/);
    expect(await run(leadTools(ctx("lead")).message_agent, { role: "lead", message: "me" })).toMatch(/no such role/);
    expect(sent).toEqual([
      ["Writer", "hello"],
      ["lead", "question"],
    ]);
  });

  it(`allows ${MAX_MESSAGES_PER_TURN} messages in one turn`, async () => {
    const t = leadTools(ctx("lead"));
    for (let i = 0; i < MAX_MESSAGES_PER_TURN; i++) expect(await run(t.message_agent, { role: "Writer", message: `m${i}` })).toMatch(/sent/);
    expect(await run(t.message_agent, { role: "Writer", message: "too many" })).toMatch(/at most 3/);
    expect(sent).toHaveLength(MAX_MESSAGES_PER_TURN);
  });
});
