import { describe, it, expect } from "vitest";
import { parseTeamConfig, roleNeedsApprovals, teamModelProblem, type RoleConfig } from "@/lib/teams/config";
import { TEAM_TEMPLATES, templateConfig } from "@/lib/teams/templates";
import { senderName, agentMessageModelText, parseAgentMessagePart } from "@/lib/chat/agentMessages";

const worker = (over: Record<string, unknown> = {}) => ({ name: "Finder", model: "mock/echo", instructions: "do it", tools: [], ...over });
const team = (over: Record<string, unknown> = {}) => ({ goal: "g", lead: { model: "mock/echo" }, workers: [worker()], ...over });

describe("team models", () => {
  it("refuses browser-run and blocked models at save", () => {
    for (const id of ["claude-code/sonnet", "chrome/gemini-nano", "codex/gpt-5", ""]) expect(teamModelProblem(id), id).toBeTruthy();
    expect(teamModelProblem("mock/echo")).toBeNull();
    expect(parseTeamConfig(team({ lead: { model: "claude-code/opus" } }))).toMatchObject({ error: expect.stringMatching(/^Lead:/) });
    expect(parseTeamConfig(team({ workers: [worker({ model: "chrome/gemini-nano" })] }))).toMatchObject({ error: expect.stringMatching(/^Finder:/) });
  });
});

describe("team config", () => {
  it("fills the defaults: 300k tokens, 30 minutes, 2 in parallel", () => {
    const r = parseTeamConfig(team());
    expect(r).toMatchObject({ config: { budget: { maxTokens: 300_000, maxMinutes: 30 }, maxParallel: 2 } });
  });

  it("holds the limits: 4 roles, parallel 3, unique names, no role called lead, offered tools only", () => {
    expect(parseTeamConfig(team({ workers: Array.from({ length: 5 }, (_, i) => worker({ name: `W${i}` })) }))).toHaveProperty("error");
    expect(parseTeamConfig(team({ maxParallel: 4 }))).toHaveProperty("error");
    expect(parseTeamConfig(team({ workers: [worker(), worker({ name: "finder" })] }))).toHaveProperty("error");
    expect(parseTeamConfig(team({ workers: [worker({ name: "Lead" })] }))).toHaveProperty("error");
    expect(parseTeamConfig(team({ workers: [worker({ tools: ["executeCode"] })] }))).toHaveProperty("error");
    expect(parseTeamConfig(team({ workers: [] }))).toHaveProperty("error");
    expect(parseTeamConfig(team({ goal: "  " }))).toHaveProperty("error");
  });

  it("both templates are valid once a model is picked", () => {
    expect(TEAM_TEMPLATES).toHaveLength(2);
    for (const t of TEAM_TEMPLATES) expect(parseTeamConfig(templateConfig(t.id, "mock/echo")), t.id).toHaveProperty("config");
  });
});

describe("approvals", () => {
  const role = (over: Partial<RoleConfig>): RoleConfig => ({ name: "r", model: "m", instructions: "", tools: [], mcpTools: [], apps: [], autoAllow: [], desktop: false, sites: [], ...over });
  it("a role with MCP tools, apps or fetchUrl may stop for an answer, so it needs the signing secret", () => {
    expect(roleNeedsApprovals(role({}))).toBe(false);
    expect(roleNeedsApprovals(role({ tools: ["calculator"] }))).toBe(true); // any tool: the untrusted-text gate can ask
    expect(roleNeedsApprovals(role({ tools: ["fetchUrl"] }))).toBe(true);
    expect(roleNeedsApprovals(role({ mcpTools: ["mcp_gh_create_issue"] }))).toBe(true);
    expect(roleNeedsApprovals(role({ apps: ["printpro3d"] }))).toBe(true);
  });
});

describe("team messages", () => {
  it("a team sender is accepted and framed as another agent, not the user", () => {
    const data = { from: "team" as const, fromConversationId: "c1", fromTitle: "Writer", hop: 1 };
    expect(parseAgentMessagePart({ type: "data-agent-message", data })).toEqual(data);
    expect(senderName({ from: "team", fromTitle: "" })).toBe("a team agent");
    expect(agentMessageModelText(data, "hi")).toContain("another agent on the team, not the user");
  });
});
