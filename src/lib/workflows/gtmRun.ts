// The GTM rule card's logic, pure: rows in, items out. Compliance, suppression, routing, follow-up timing and scoring
// are code from src/lib/gtm; nothing here asks a model, reads a table or touches the network.
import { isOperatingMarket, isCollectable, parseMarkets } from "@/lib/gtm/market";
import { qualify, rankCompanies, type QualifyTargets } from "@/lib/gtm/qualify";
import { DEFAULT_POLICY, dueFollowUps } from "@/lib/gtm/followup";
import { campaignFromRows, rowToCompany, rowToPerson, type RowItem } from "@/lib/gtm/rows";
import { resolveIdentifiers } from "@/lib/gtm/identifiers";
import { isSuppressed, route, scoreSegments, screen, suppressionSet, type ComplianceContext } from "@/lib/gtm/services";
import type { Channel, ChannelPlan, Person, Segment } from "@/lib/gtm/types";

export type GtmRule = "accounts" | "outreach" | "followups" | "scoreboard";
/** A row as the rules read it, and as they hand it on: its columns, `status`, and `_rowId` when it came from a table. */
export type GtmRow = RowItem & { _rowId?: string };
export type GtmItem = Record<string, unknown> & { reasons: string[] };
export interface GtmResult {
  items: GtmItem[];
  count: number;
  removed: GtmItem[];
}

const CHANNELS: Channel[] = ["linkedin", "email", "whatsapp", "x", "instagram", "webform", "phone"];

// ponytail: one signal (headcount) until segments carry their own targets; add them to the rows then.
const ACCOUNT_TARGETS: QualifyTargets = { minEmployees: 20 };

const text = (r: GtmRow, key: string): string => {
  const v = r[key];
  return typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
};

const tag = (r: GtmRow, reasons: string[], extra: Record<string, unknown> = {}): GtmItem => ({ ...r, ...extra, reasons });

const result = (items: GtmItem[], removed: GtmItem[]): GtmResult => ({ items, count: items.length, removed });

const suppressionRows = (rows: GtmRow[]) =>
  rows.map((r) => ({ email: text(r, "email"), domain: text(r, "domain"), linkedinUrl: text(r, "linkedinUrl"), status: r.status }));

/** The calendar day of a stored date (ISO or yyyy-mm-dd), or "" when it is not one. */
function dayOf(value: unknown): string {
  const d = new Date(String(value ?? ""));
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/** What goes out today already, by channel: one per row sent today, since only the last send time is stored. */
function sentTodayBy(rows: GtmRow[], now: Date): Partial<Record<Channel, number>> {
  const today = now.toISOString().slice(0, 10);
  const out: Partial<Record<Channel, number>> = {};
  for (const r of rows) {
    const ch = text(r, "channel") as Channel;
    if (CHANNELS.includes(ch) && dayOf(r["lastSentAt"]) === today) out[ch] = (out[ch] ?? 0) + 1;
  }
  return out;
}

function complianceContext(rows: GtmRow[], suppress: string, now: Date): ComplianceContext {
  const alreadyContacted = new Set<string>();
  for (const r of rows) {
    const ch = text(r, "channel");
    if (ch && (r.status === "sent" || text(r, "lastSentAt"))) alreadyContacted.add(`${text(r, "id")}:${ch}`);
  }
  return { suppressed: suppressionSet(suppress, suppressionRows(rows)), alreadyContacted, now: now.toISOString() };
}

/** Screens every channel, then routes. Suppression is reported first: it is the reason that must never be lost. */
function planFor(person: Person, ctx: ComplianceContext, sentToday: Partial<Record<Channel, number>>): { plan: ChannelPlan; suppressed: boolean } {
  const decisions = CHANNELS.map((c) => screen(person, c, ctx));
  const plan = route(person, decisions, sentToday, resolveIdentifiers(person));
  return { plan, suppressed: decisions.some((d) => d.code === "suppressed") };
}

function accounts(rows: GtmRow[], markets: string[]): GtmResult {
  const items: { row: GtmRow; company: ReturnType<typeof rowToCompany> }[] = [];
  const removed: GtmItem[] = [];
  for (const row of rows) {
    if (row.status === "disqualified") continue;
    const company = rowToCompany(row);
    if (!isOperatingMarket(company.country, markets)) {
      removed.push(tag(row, [`outside the markets we operate in (${company.country || "no country"})`]));
      continue;
    }
    company.qualification = qualify(company, ACCOUNT_TARGETS);
    items.push({ row, company });
  }
  const rowOf = new Map(items.map((x) => [x.company, x.row]));
  const ranked = rankCompanies(items.map((x) => x.company)).map((company) => {
    const q = company.qualification!;
    return tag(rowOf.get(company)!, q.reasons.map((r) => r.detail), { fitScore: q.score, band: q.band, missing: q.missing });
  });
  return result(ranked, removed);
}

function outreach(rows: GtmRow[], markets: string[], suppress: string, now: Date): GtmResult {
  const ctx = complianceContext(rows, suppress, now);
  const sentToday = sentTodayBy(rows, now);
  const items: GtmItem[] = [];
  const removed: GtmItem[] = [];
  for (const row of rows) {
    if (row.status !== "new") continue;
    if (!text(row, "id")) {
      removed.push(tag(row, ["no id, so it cannot be tracked"]));
      continue;
    }
    const person = rowToPerson(row);
    if (!isCollectable(person.company.country, person.country, markets)) {
      removed.push(tag(row, [`outside the markets we operate in (${person.company.country || "?"}/${person.country || "?"})`]));
      continue;
    }
    const { plan, suppressed } = planFor(person, ctx, sentToday);
    if (suppressed) {
      removed.push(tag(row, ["suppressed: on the suppression list"]));
      continue;
    }
    const why = [plan.rationale, ...plan.rejected.map((r) => `${r.channel}: ${r.why}`)];
    if (plan.action === "skip" || plan.action === "surface" || !plan.chosen) {
      removed.push(tag(row, why));
      continue;
    }
    // Counted at once: a batch of new people must not all pick the channel that has one slot left.
    sentToday[plan.chosen] = (sentToday[plan.chosen] ?? 0) + 1;
    items.push(tag(row, why, { channel: plan.chosen, mode: plan.action }));
  }
  return result(items, removed);
}

function followups(rows: GtmRow[], suppress: string, now: Date): GtmResult {
  const stop = suppressionSet(suppress, suppressionRows(rows));
  const campaign = campaignFromRows(rows, now);
  const rowOf = new Map(rows.filter((r) => text(r, "id")).map((r) => [text(r, "id"), r]));
  const plan = dueFollowUps(campaign, DEFAULT_POLICY, now);
  const items: GtmItem[] = [];
  const removed: GtmItem[] = [];
  for (const d of plan.due) {
    const row = rowOf.get(d.personId);
    if (!row) continue;
    if (isSuppressed(d.person, stop)) removed.push(tag(row, ["suppressed: on the suppression list"]));
    else items.push(tag(row, [`touch ${d.touch} is due: ${d.daysSince} days since the last message`], { touch: d.touch, channel: d.channel, daysSince: d.daysSince }));
  }
  for (const s of plan.skipped) {
    const row = rowOf.get(s.personId);
    if (row) removed.push(tag(row, [s.reason]));
  }
  for (const r of rows) if (r.status === "suppressed") removed.push(tag(r, ["suppressed: marked in the table"]));
  for (const d of campaign.dropped) {
    const row = rowOf.get(d.id);
    removed.push(row ? tag(row, [d.reason]) : { status: "", reasons: [d.reason] });
  }
  return result(items, removed);
}

function scoreboard(rows: GtmRow[], markets: string[], suppress: string, now: Date): GtmResult {
  const campaign = campaignFromRows(rows, now);
  const ids = [...new Set(campaign.people.map((p) => p.segmentId))].filter(Boolean);
  const segments: Segment[] = ids.map((id) => ({ id, label: id, hypothesis: "", priorFit: 0, filters: {}, market: markets[0] ?? "IN" }));
  const ctx = complianceContext(rows, suppress, now);
  const plans = campaign.people.map((p) => planFor(p, ctx, {}).plan);
  const items = scoreSegments(segments, campaign.people, plans, campaign.events, campaign.replies).map((s) => ({
    ...s,
    reasons: [`${s.sent} sent, ${s.replies} replies, ${s.reachable} of ${s.prospects} reachable: ${s.verdict ?? "no verdict"}`],
  }));
  return result(items, []);
}

/** Runs one rule over the rows. `market` and `suppress` are the card's rendered text. */
export function applyGtmRule(rule: GtmRule, rows: GtmRow[], opts: { market: string; suppress: string; now?: Date }): GtmResult {
  const now = opts.now ?? new Date();
  const markets = parseMarkets(opts.market);
  switch (rule) {
    case "accounts": return accounts(rows, markets);
    case "outreach": return outreach(rows, markets, opts.suppress, now);
    case "followups": return followups(rows, opts.suppress, now);
    case "scoreboard": return scoreboard(rows, markets, opts.suppress, now);
  }
}
