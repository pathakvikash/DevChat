import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { test, expect } from "./fixtures";
import { composer, createChat, openChat } from "./helpers";

const APP_ID = "e2e-prompts";
const PROMPTS = [
  { id: "code-review", title: "Code review", subtitle: "dev · Review this [[lang]] code", variables: ["lang"], fill: { tool: "render_prompt", args: { name: "Code review" } } },
  { id: "standup", title: "Standup", subtitle: "team · Daily notes", insert: "Yesterday:\nToday:" },
];

// Stub sibling app on localhost (no prompt_manager needed): a manifest with `suggest` plus a stateless MCP endpoint
// with two read-only tools, suggest_prompts and render_prompt. It records every query it receives.
async function startPromptsApp(): Promise<{ server: Server; url: string; queries: string[]; renders: unknown[] }> {
  const queries: string[] = [];
  const renders: unknown[] = [];
  const server = createServer(async (req, res) => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (req.url === "/.well-known/orrery-app.json") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({
        manifestVersion: 1, id: APP_ID, name: "Prompt Stub", baseUrl: origin, description: "Prompts", goodFor: "Tests",
        mcp: { url: `${origin}/api/mcp` }, auth: "none", capabilities: [], deepLinks: {}, permission: "read",
        suggest: { tool: "suggest_prompts", label: "Prompts", minChars: 0 },
      }));
    }
    if (req.url === "/api/mcp") {
      const mcp = new McpServer({ name: APP_ID, version: "1.0.0" });
      mcp.registerTool("suggest_prompts", { description: "Search prompts", inputSchema: { query: z.string(), limit: z.number() }, annotations: { readOnlyHint: true } }, async ({ query, limit }) => {
        queries.push(query);
        const items = PROMPTS.filter((p) => p.title.toLowerCase().includes(query.toLowerCase())).slice(0, limit);
        return { content: [{ type: "text", text: `${items.length} prompts` }], structuredContent: { orrery: 1, type: "suggestions", items } };
      });
      mcp.registerTool("render_prompt", { description: "Render a prompt", inputSchema: { name: z.string(), variables: z.record(z.string()).optional() }, annotations: { readOnlyHint: true } }, async (args) => {
        renders.push(args);
        if (args.variables?.lang === "slow") await new Promise((r) => setTimeout(r, 1500)); // for the stale-fill test
        return { content: [{ type: "text", text: `Review this ${args.variables?.lang ?? "?"} code` }] };
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void mcp.close(); });
      await mcp.connect(transport);
      let raw = "";
      for await (const chunk of req) raw += chunk;
      return transport.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, queries, renders };
}

test("composer prompts from an app: search, arrow keys, fill a variable, insert without sending", async ({ page, request }) => {
  const stub = await startPromptsApp();
  try {
    const reg = await request.post("/api/apps", { data: { url: stub.url, approve: true } });
    expect(reg.ok()).toBe(true);
    expect((await reg.json()).app.suggest).toMatchObject({ tool: "suggest_prompts", label: "Prompts" });

    const urls: string[] = [];
    const fillBodies: string[] = [];
    page.on("request", (r) => {
      urls.push(r.url());
      if (new URL(r.url()).pathname === "/api/apps/suggest/fill") fillBodies.push(r.postData() ?? "");
    });
    await openChat(page, await createChat(request, { title: "Prompts from apps" }));

    const DRAFT = "DRAFTSECRET42 ";
    await composer(page).fill(DRAFT);
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    const pop = page.getByTestId("app-suggest-popover");
    const search = pop.getByRole("combobox", { name: "Search prompts" });
    await expect(search).toBeFocused();
    await expect(pop.getByRole("option")).toHaveCount(2);
    await expect(page.getByText("2 prompts", { exact: true })).toBeAttached(); // live region

    // Filter, then clear: the list follows the popover's own search text.
    await search.fill("stand");
    await expect(pop.getByRole("option")).toHaveCount(1);
    await expect(pop.getByRole("option", { name: /Standup/ })).toBeVisible();
    await search.fill("zzz");
    await expect(pop.getByText("No matching prompts").last()).toBeVisible(); // the first is the live region
    await search.fill("");
    await expect(pop.getByRole("option")).toHaveCount(2);

    // Arrow keys move the active option (aria-activedescendant follows).
    const first = pop.getByRole("option").nth(0);
    const second = pop.getByRole("option").nth(1);
    await expect(first).toHaveAttribute("aria-selected", "true");
    await search.press("ArrowDown");
    await expect(second).toHaveAttribute("aria-selected", "true");
    await expect(search).toHaveAttribute("aria-activedescendant", (await second.getAttribute("id"))!);
    await search.press("ArrowUp");
    await expect(first).toHaveAttribute("aria-selected", "true");

    // Code review has a variable: the form opens with the field focused; Enter in the last field inserts.
    await search.press("Enter");
    const lang = pop.getByLabel("lang", { exact: true });
    await expect(lang).toBeFocused();
    await lang.fill("TypeScript");
    await lang.press("Enter");
    await expect(pop).toHaveCount(0);
    await expect(composer(page)).toHaveValue(`${DRAFT}Review this TypeScript code`);
    await expect(composer(page)).toBeFocused();

    // Esc closes the popover and returns focus to the composer.
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    await expect(pop.getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);
    await expect(composer(page)).toBeFocused();
    await expect(composer(page)).toHaveValue(`${DRAFT}Review this TypeScript code`);

    // Nothing was sent, and the draft never left the page: not in any suggest URL, not in any query the app saw.
    expect(urls.filter((u) => new URL(u).pathname === "/api/chat")).toEqual([]);
    const suggestUrls = urls.filter((u) => new URL(u).pathname === "/api/apps/suggest");
    expect(suggestUrls.length).toBeGreaterThan(0);
    for (const u of suggestUrls) expect(u).not.toContain("DRAFTSECRET42");
    expect(stub.queries.some((q) => q.includes("DRAFTSECRET42"))).toBe(false);
    expect(fillBodies.length).toBe(1);
    expect(fillBodies[0]).not.toContain("DRAFTSECRET42");
    expect(stub.renders).toEqual([{ name: "Code review", variables: { lang: "TypeScript" } }]);

    // A fill still in flight when the user types in the composer is dropped: the typed text stays, nothing is inserted.
    await composer(page).fill("");
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    await expect(pop.getByRole("option")).toHaveCount(2);
    await pop.getByRole("combobox").press("Enter");
    await pop.getByLabel("lang", { exact: true }).fill("slow");
    await pop.getByLabel("lang", { exact: true }).press("Enter");
    await expect.poll(() => stub.renders.length).toBe(2); // the slow fill reached the app
    await composer(page).click();
    await page.keyboard.type("typed meanwhile");
    await expect(pop).toHaveCount(0);
    await page.waitForTimeout(2000); // past the stub's 1.5 s delay
    await expect(composer(page)).toHaveValue("typed meanwhile");
  } finally {
    await request.delete(`/api/apps/${APP_ID}`);
    stub.server.close();
  }
});
