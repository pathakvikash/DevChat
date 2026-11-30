/** Table rows (plain column values plus a status) to the domain types the rules read. */
import { normaliseCountry, normaliseDomain } from "./discovery";
import type { Campaign, Channel, Company, OutreachEvent, Person, ReplyInsight } from "./types";

/** One row of a prospect table: column values by name, plus the row's workflow status. */
export type RowItem = { status: string; [column: string]: unknown };

const str = (r: RowItem, key: string): string => {
  const v = r[key];
  return typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
};
const opt = (r: RowItem, key: string): string | undefined => str(r, key) || undefined;

const CHANNELS: ReadonlySet<string> = new Set<Channel>([
  "linkedin", "email", "whatsapp", "x", "instagram", "webform", "phone",
]);

/** Columns: company, domain, companyCountry, industry, employees, roleEmail, webFormUrl, companyWhatsapp, companyX, companyInstagram. */
export function rowToCompany(r: RowItem): Company {
  const domain = normaliseDomain(str(r, "domain"));
  const employees = Number(r["employees"]);
  const whatsapp = opt(r, "companyWhatsapp");
  const x = opt(r, "companyX");
  const instagram = opt(r, "companyInstagram");
  return {
    id: `co-${domain || str(r, "id")}`,
    name: str(r, "company") || domain,
    domain,
    country: normaliseCountry(str(r, "companyCountry") || str(r, "country")) ?? "",
    employees: Number.isFinite(employees) && employees > 0 ? employees : 1,
    industry: str(r, "industry") || "Unknown",
    socials: {
      ...(x ? { x } : {}),
      ...(instagram ? { instagram } : {}),
      ...(whatsapp ? { whatsapp } : {}),
    },
    ...(opt(r, "roleEmail") ? { roleEmail: opt(r, "roleEmail")! } : {}),
    ...(opt(r, "webFormUrl") ? { webFormUrl: opt(r, "webFormUrl")! } : {}),
  };
}

/** Columns: id, segmentId, firstName, lastName, title, country, linkedinUrl, email, phone, x, instagram, whatsapp. */
export function rowToPerson(r: RowItem): Person {
  const x = opt(r, "x");
  const instagram = opt(r, "instagram");
  const whatsapp = opt(r, "whatsapp");
  const company = rowToCompany(r);
  return {
    id: str(r, "id"),
    segmentId: str(r, "segmentId"),
    firstName: str(r, "firstName"),
    lastName: str(r, "lastName"),
    title: str(r, "title") || "Unknown",
    company,
    // An unrecognised country stays empty (fails closed in `screen`); only a blank one inherits the company's.
    country: str(r, "country") ? (normaliseCountry(str(r, "country")) ?? "") : company.country,
    ...(opt(r, "linkedinUrl") ? { linkedinUrl: opt(r, "linkedinUrl")! } : {}),
    ...(opt(r, "email") ? { email: opt(r, "email")! } : {}),
    ...(opt(r, "phone") ? { phone: opt(r, "phone")! } : {}),
    handles: {
      ...(x ? { x } : {}),
      ...(instagram ? { instagram } : {}),
      ...(whatsapp ? { whatsapp } : {}),
    },
  };
}

/** Most touches a row may claim: a typo of 9999 must not become thousands of events. */
const MAX_TOUCHES = 10;
const LATEST_YEAR = 2100;

/** A stored send time that is a real date, not in a nonsense year; else null. */
function sendTime(v: string): Date | null {
  const d = new Date(v);
  return Number.isFinite(d.getTime()) && d.getUTCFullYear() <= LATEST_YEAR && d.getUTCFullYear() >= 2000 ? d : null;
}

/**
 * Rows to the slice of a campaign the follow-up rules read. `touch` sends are all dated at
 * `lastSentAt`, because only the latest send time is stored; the rules read the count and the last.
 * Suppressed rows are left out, so they can never come back as due, and so are rows with no id
 * (they would merge into one person) or with a send time that is not a real date: `dropped` says why.
 * Suppression from a list is the caller's: `dueFollowUps` knows nothing of it.
 */
export function campaignFromRows(rows: RowItem[], now: Date): Campaign & { dropped: { id: string; reason: string }[] } {
  const people: Person[] = [];
  const events: OutreachEvent[] = [];
  const replies: ReplyInsight[] = [];
  const meetings: Campaign["meetings"] = [];
  const dropped: { id: string; reason: string }[] = [];

  for (const r of rows) {
    if (r.status.toLowerCase() === "suppressed") continue;
    const id = str(r, "id");
    if (!id) { dropped.push({ id: "", reason: "no_id" }); continue; }
    const lastSentAt = str(r, "lastSentAt");
    if (lastSentAt && !sendTime(lastSentAt)) { dropped.push({ id, reason: "bad_last_sent_at" }); continue; }
    const person = rowToPerson(r);
    people.push(person);

    const channel: Channel = CHANNELS.has(str(r, "channel")) ? (str(r, "channel") as Channel) : "email";
    const touches = Math.min(Math.max(Number(r["touch"]) || 0, lastSentAt ? 1 : 0), MAX_TOUCHES);
    if (lastSentAt) {
      for (let t = 1; t <= touches; t++) {
        events.push({
          id: `e-${person.id}-${t}`, personId: person.id, segmentId: person.segmentId,
          channel, state: "sent", at: lastSentAt, touch: t,
        });
      }
    }
    if (r.status === "bounced") {
      events.push({
        id: `b-${person.id}`, personId: person.id, segmentId: person.segmentId,
        channel, state: "bounced", at: lastSentAt || now.toISOString(),
      });
    }

    const repliedAt = str(r, "repliedAt");
    if (repliedAt || r.status === "replied") {
      replies.push({
        personId: person.id, segmentId: person.segmentId,
        hypothesisVerdict: "neutral", hot: false, at: repliedAt || now.toISOString(),
      });
    }
    if (r.status === "booked") meetings.push({ personId: person.id });
  }

  return {
    id: "rows",
    createdAt: now.toISOString(),
    segments: [],
    people,
    events,
    replies,
    meetings,
    drafts: [],
    dropped,
  };
}
