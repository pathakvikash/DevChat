import { test, expect, type APIRequestContext, type Page } from "./fixtures";

// Agent teams under mock/team (src/lib/mockModels.ts): the lead creates two tasks and gives them to the first two roles, each
// worker finishes its task, and the lead ends the run with a fixed summary. `approve: searchChats` in the goal makes the first
// worker call searchChats, which asks the user first in a team. `burn tokens` makes the lead's first turn count 600 tokens a step.
// No network and no real model. One team runs at a time per user, so the tests run in order and clean up after themselves.
test.describe.configure({ mode: "serial" });

type Role = { name: string; model: string; instructions: string; tools?: string[] };
const worker = (name: string, tools: string[] = []): Role => ({ name, model: "mock/team", instructions: `You are ${name}.`, tools });

async function reset(request: APIRequestContext) {
  const { teams } = await (await request.get("/api/teams")).json();
  for (const t of teams) {
    for (const r of t.runs) await request.post(`/api/team-runs/${r.id}/cancel`);
    await request.delete(`/api/teams/${t.id}`);
  }
}

async function newTeam(request: APIRequestContext, name: string, config: Record<string, unknown>): Promise<string> {
  const res = await request.post("/api/teams", { data: { name, config: { lead: { model: "mock/team", instructions: "" }, ...config } } });
  expect(res.status()).toBe(201);
  return (await res.json()).id;
}

async function start(request: APIRequestContext, teamId: string): Promise<string> {
  const res = await request.post(`/api/teams/${teamId}/start`);
  expect(res.status()).toBe(202);
  return (await res.json()).runId;
}

const runState = (page: Page) => page.getByTestId("run-state");

test.beforeEach(async ({ request }) => reset(request));
test.afterAll(async ({ request }) => reset(request));

test("a template team is set up in the form, runs, and ends with the lead's summary", async ({ page, request }) => {
  await page.goto("/teams");
  await page.getByRole("button", { name: /Research and brief/ }).click();
  // The template starts from the first server model; pick the mock team model for the lead, and the workers follow it.
  await page.getByRole("group", { name: "Lead" }).getByRole("button", { name: /^Mock Echo/ }).click();
  await page.getByRole("button", { name: /^Mock Team/ }).click();
  await expect(page.getByTestId("role-editor")).toHaveCount(2);
  await page.getByRole("button", { name: "Save and run" }).click();

  await expect(page).toHaveURL(/\/teams\/runs\/[\w-]+$/, { timeout: 45_000 });
  await expect(runState(page)).toContainText("Done", { timeout: 45_000 });
  await expect(page.getByTestId("run-summary")).toContainText("Mock team summary (deterministic)");
  await expect(page.getByTestId("board-task")).toHaveCount(2);
  await expect(page.getByTestId("board-task").filter({ hasText: "Mock task one" })).toContainText("Mock result for Mock task one");
  await expect(page.getByTestId("run-budget")).toContainText("tokens");
  for (const role of ["lead", "Researcher A", "Researcher B"]) await expect(page.getByTestId(`agent-${role}`)).toBeVisible();

  // The list shows the team with a link to the run, and the board is a real table.
  await page.goto("/teams");
  await expect(page.getByRole("list", { name: "Recent runs of Research and brief" })).toContainText("Done");
  const { teams } = await (await request.get("/api/teams")).json();
  expect(teams).toHaveLength(1);
});

test("Allow on an approval card lets the worker's call run once, and the run finishes", async ({ page, request }) => {
  const teamId = await newTeam(request, "Approval team", { goal: "Check the archive. approve: searchChats", workers: [worker("Checker", ["searchChats"]), worker("Helper")] });
  const runId = await start(request, teamId);
  await page.goto(`/teams/runs/${runId}`);

  const strip = page.getByTestId("needs-ok");
  await expect(strip).toBeVisible({ timeout: 45_000 });
  await expect(runState(page)).toContainText("Needs your OK");
  await strip.getByRole("button", { name: "Checker" }).click();
  const card = page.getByRole("group", { name: /^Needs your OK:/ });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Allow", exact: true }).click();

  await expect(runState(page)).toContainText("Done", { timeout: 45_000 });
  await expect(strip).toBeHidden();

  // The call ran exactly once and its result is saved with the worker's chat; a second answer is refused.
  const run = await (await request.get(`/api/team-runs/${runId}`)).json();
  const conv = await (await request.get(`/api/conversations/${run.agents.Checker.conversationId}`)).json();
  const calls = conv.messages.flatMap((m: { parts: string | null }) => JSON.parse(m.parts ?? "[]")).filter((p: { type: string }) => p.type === "tool-searchChats");
  expect(calls).toHaveLength(1);
  expect(calls[0].state).toBe("output-available");
  const again = await request.post(`/api/team-runs/${runId}/approvals`, { data: { conversationId: run.agents.Checker.conversationId, approvalId: calls[0].approval.id, approved: true } });
  expect(again.status()).toBe(409);
});

test("Deny never runs the call", async ({ page, request }) => {
  const teamId = await newTeam(request, "Deny team", { goal: "Check the archive. approve: searchChats", workers: [worker("Checker", ["searchChats"]), worker("Helper")] });
  const runId = await start(request, teamId);
  await page.goto(`/teams/runs/${runId}`);
  await page.getByTestId("needs-ok").getByRole("button", { name: "Checker" }).click({ timeout: 45_000 });
  await page.getByRole("group", { name: /^Needs your OK:/ }).getByRole("button", { name: "Deny" }).click();
  await expect(runState(page)).toContainText("Done", { timeout: 45_000 });
  const run = await (await request.get(`/api/team-runs/${runId}`)).json();
  const conv = await (await request.get(`/api/conversations/${run.agents.Checker.conversationId}`)).json();
  const calls = conv.messages.flatMap((m: { parts: string | null }) => JSON.parse(m.parts ?? "[]")).filter((p: { type: string }) => p.type === "tool-searchChats");
  expect(calls.every((p: { state: string }) => p.state !== "output-available")).toBe(true);
});

test("Cancel stops a run in progress, and a steering message is queued for the agent", async ({ page, request }) => {
  // A slow lead keeps the run going long enough to act on it.
  const teamId = await newTeam(request, "Cancel team", { goal: "Take your time.", lead: { model: "mock/slow", instructions: "" }, workers: [worker("A")] });
  const runId = await start(request, teamId);
  await page.goto(`/teams/runs/${runId}`);
  await expect(runState(page)).toContainText("Running");

  await page.getByRole("textbox", { name: "Message to Lead" }).fill("Focus on pricing");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Queued for Lead")).toBeVisible();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(runState(page)).toContainText("Cancelled");
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeHidden();
  expect((await (await request.get(`/api/team-runs/${runId}`)).json()).state).toBe("cancelled");
});

test("a tiny budget pauses the run; raising it resumes the run to the end", async ({ page, request }) => {
  const teamId = await newTeam(request, "Budget team", { goal: "Small budget. burn tokens", workers: [worker("A"), worker("B")], budget: { maxTokens: 1000, maxMinutes: 30 } });
  const runId = await start(request, teamId);
  await page.goto(`/teams/runs/${runId}`);

  await expect(runState(page)).toContainText("Paused", { timeout: 45_000 });
  await expect(page.getByTestId("run-error")).toContainText("Budget reached");
  await expect(page.getByRole("button", { name: "Resume" })).toBeDisabled();

  await page.getByRole("button", { name: "Raise budget" }).click();
  await page.getByLabel("Tokens").fill("200000");
  await page.getByRole("button", { name: "Raise and resume" }).click();
  await expect(runState(page)).toContainText("Done", { timeout: 45_000 });
});

test("the team form shows the server's refusal in plain words", async ({ page }) => {
  await page.goto("/teams");
  await page.getByRole("button", { name: /Blank team/ }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("team-error")).toContainText("goal");
});
