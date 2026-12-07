import { LINK_FRESH_MS, MAX_SITES, siteOrigin } from "./config";

/** What the bridge's /health said about desktops, or why it said nothing. */
export type DesktopsHealth = "unreachable" | "unpaired" | "off" | "no-docker" | "ready";

export const DESKTOPS_COMMAND = "npm run bridge -- --desktops on";

/** The `desktops` field of a /health answer; without a valid token the bridge sends only `{ protocol }`, which reads as unpaired. */
export function desktopsHealth(body: unknown): DesktopsHealth {
  const d = (body as { desktops?: unknown } | null)?.desktops;
  return d === "off" || d === "no-docker" || d === "ready" ? d : "unpaired";
}

/** The three setup steps; `done` when all hold. A link counts as seen for LINK_FRESH_MS after its last poll. */
export function setupSteps(health: DesktopsHealth, links: { lastSeenAt: string | null }[], now = Date.now()) {
  const bridge = health === "no-docker" || health === "ready";
  const docker = health === "ready";
  const linked = links.some((l) => !!l.lastSeenAt && now - new Date(l.lastSeenAt).getTime() < LINK_FRESH_MS);
  return { bridge, docker, linked, done: bridge && docker && linked };
}

/** A plain reason the sites list can't be used, or null. */
export function sitesProblem(sites: string[]): string | null {
  if (sites.length > MAX_SITES) return `Allowed sites: up to ${MAX_SITES}.`;
  const bad = sites.find((s) => siteOrigin(s) === null);
  return bad ? `"${bad}" is not a web address like https://example.com.` : null;
}
