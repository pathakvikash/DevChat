import { test, expect, type APIRequestContext } from "./fixtures";
import { deleteAllChats, storedMessages } from "./helpers";

// The GTM templates under mock/workflow, whose canned answers are in src/lib/mockModels.ts: three accounts
// (Greenfield Academy and Lakeview School clear the headcount bar, Tiny Tutors does not) and one contact per account at
// that account's domain. No network, no real model, and nothing is ever sent: the last card only posts to a chat.
const GREENFIELD = "greenfield.example.in";

type Graph = { vars: Array<{ key: string; label: string; value: string }>; nodes: Array<{ id: string; config: Record<string, unknown> }> };
type Row = { id: string; status: string; data: Record<string, unknown> };

async function reset(request: APIRequestContext) {
  for (const w of (await (await request.get("/api/workflows")).json()) as Array<{ id: string }>) await request.delete(`/api/workflows/${w.id}`);
  for (const t of (await (await request.get("/api/tables")).json()) as Array<{ id: string }>) await request.delete(`/api/tables/${t.id}`);
  await deleteAllChats(request);
}

async function create(request: APIRequestContext, template: "gtm" | "gtm-followups", tweak: (g: Graph) => void = () => {}): Promise<string> {
  const res = await request.post("/api/workflows", { data: { template, model: "mock/workflow" } });
  expect(res.status()).toBe(201);
  const id = (await res.json()).id;
  const { graph } = await (await request.get(`/api/workflows/${id}`)).json();
  tweak(graph);
  expect((await request.patch(`/api/workflows/${id}`, { data: { graph } })).ok()).toBe(true);
  return id;
}

const setVar = (g: Graph, key: string, value: string) => (g.vars.find((v) => v.key === key)!.value = value);

async function startRun(request: APIRequestContext, workflowId: string): Promise<string> {
  const res = await request.post(`/api/workflows/${workflowId}/runs`);
  expect(res.status()).toBe(202);
  return (await res.json()).runId;
}

const cardRun = async (request: APIRequestContext, runId: string, node: string) => {
  const res = await request.get(`/api/workflow-runs/${runId}?node=${node}`);
  return res.ok() ? ((await res.json()) as { status: string; output?: Record<string, unknown> }) : null;
};
const waitCard = (request: APIRequestContext, runId: string, node: string, status: string) =>
  expect.poll(async () => (await cardRun(request, runId, node))?.status, { timeout: 60_000 }).toBe(status);

async function table(request: APIRequestContext, name: string) {
  const t = ((await (await request.get("/api/tables")).json()) as Array<{ id: string; name: string }>).find((x) => x.name === name);
  expect(t, `the ${name} table`).toBeTruthy();
  const rows = (await (await request.get(`/api/tables/${t!.id}/rows`)).json()).rows as Row[];
  return { id: t!.id, rows };
}

const resume = async (request: APIRequestContext, runId: string, nodeId: string, rowIds: string[]) =>
  expect((await request.post(`/api/workflow-runs/${runId}/resume`, { data: { nodeId, rowIds } })).status()).toBe(202);

const campaignChats = async (request: APIRequestContext) =>
  ((await (await request.get("/api/conversations")).json()) as Array<{ id: string; title: string }>).filter((c) => c.title === "GTM campaign");

test.beforeEach(async ({ request }) => {
  await reset(request);
});

test("creating the GTM template makes 18 cards, both tables and one campaign chat", async ({ request }) => {
  const id = await create(request, "gtm");
  const { graph } = await (await request.get(`/api/workflows/${id}`)).json();
  expect(graph.nodes).toHaveLength(18);
  expect(graph.nodes.filter((n: { type: string }) => n.type === "pickRows")).toHaveLength(2);
  expect((await table(request, "GTM accounts")).id).toBeTruthy();
  const outreach = await table(request, "GTM outreach");
  expect(graph.nodes.find((n: { id: string }) => n.id === "approve").config.tableId).toBe(outreach.id);

  // a second GTM workflow reuses the chat
  const chats = await campaignChats(request);
  expect(chats).toHaveLength(1);
  await create(request, "gtm-followups");
  expect(await campaignChats(request)).toHaveLength(1);
  expect(graph.nodes.find((n: { id: string }) => n.id === "post").config.chat).toBe(chats[0].id);
});

test("a run pauses at the account pick, with the accounts saved and scored", async ({ request }) => {
  const id = await create(request, "gtm");
  const runId = await startRun(request, id);
  await waitCard(request, runId, "pick", "waiting");
  expect((await (await request.get(`/api/workflow-runs/${runId}`)).json()).state).toBe("waiting");
  const { rows } = await table(request, "GTM accounts");
  expect(rows).toHaveLength(3);
  const score = (company: string) => rows.find((r) => r.data.company === company)!.data.fitScore;
  expect(score("Greenfield Academy")).toBe(1);
  expect(score("Tiny Tutors")).toBe(0);
  // the research card has not run
  expect((await cardRun(request, runId, "research"))?.status ?? "not run").not.toBe("succeeded");
});

test("a suppressed contact never reaches drafts, and nothing is posted before approval", async ({ request }) => {
  const id = await create(request, "gtm", (g) => setVar(g, "suppress", GREENFIELD));
  const runId = await startRun(request, id);
  await waitCard(request, runId, "pick", "waiting");
  await resume(request, runId, "pick", (await table(request, "GTM accounts")).rows.map((r) => r.id));
  await waitCard(request, runId, "approve", "waiting");

  const { rows } = await table(request, "GTM outreach");
  expect(rows).toHaveLength(3);
  const byDomain = (d: string) => rows.find((r) => r.data.domain === d)!;
  expect(byDomain(GREENFIELD).status).toBe("new");
  expect(byDomain(GREENFIELD).data.draft).toBeUndefined();
  expect(byDomain("lakeview.example.in")).toMatchObject({ status: "drafted", data: { draft: "mock draft", channel: "linkedin", mode: "assist" } });
  const screened = (await cardRun(request, runId, "outreach"))!.output as { count: number; removed: Array<{ domain: string; reasons: string[] }> };
  expect(screened.count).toBe(2);
  expect(screened.removed).toHaveLength(1);
  expect(screened.removed[0].domain).toBe(GREENFIELD);
  expect(screened.removed[0].reasons[0]).toContain("suppressed");

  // nothing has been posted while the run waits for approval
  const [chat] = await campaignChats(request);
  expect(await storedMessages(request, chat.id)).toHaveLength(0);
  expect(await cardRun(request, runId, "post")).toBeNull();

  // approving one draft posts exactly that one, for the user to send
  const lakeview = byDomain("lakeview.example.in");
  await resume(request, runId, "approve", [lakeview.id]);
  await waitCard(request, runId, "post", "succeeded");
  const posted = await storedMessages(request, chat.id);
  expect(posted).toHaveLength(1);
  expect(posted[0].content).toContain("Nothing has been sent");
  expect(posted[0].content).toContain("lakeview.example.in");
  expect(posted[0].content).not.toContain("tinytutors.example.in");
  expect((await table(request, "GTM outreach")).rows.find((r) => r.id === lakeview.id)!.status).toBe("approved");
});

test("the follow-ups template skips a replied row", async ({ request }) => {
  const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, segmentId: "s1", firstName: "Asha", lastName: id, title: "Head", country: "IN", company: "Co", domain: `${id}.example.in`, companyCountry: "IN",
    email: `${id}@${id}.example.in`, channel: "email", touch: 1, lastSentAt: ago(10), status: "sent", ...over,
  });
  const rows = [row("due"), row("replied", { status: "replied", repliedAt: ago(2) })];
  // The rows come from a variable, so the spec needs no way to write sent dates into the table.
  const id = await create(request, "gtm-followups", (g) => {
    g.vars.push({ key: "rows", label: "Rows", value: JSON.stringify(rows) });
    Object.assign(g.nodes.find((n) => n.id === "due")!.config, { tableId: "", list: "{{vars.rows}}" });
  });
  const runId = await startRun(request, id);
  await waitCard(request, runId, "due", "succeeded");
  const out = (await cardRun(request, runId, "due"))!.output as { items: Array<{ id: string }>; removed: Array<{ id: string; reasons: string[] }> };
  expect(out.items.map((i) => i.id)).toEqual(["due"]);
  expect(out.removed.find((r) => r.id === "replied")!.reasons).toEqual(["replied"]);
});
