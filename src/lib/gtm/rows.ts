/** Table rows (plain column values plus a status) to the domain types the rules read. */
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

/** Columns: company, domain, companyCountry, industry, employees, roleEmail, webFormUrl, companyWhatsapp. */
export function rowToCompany(r: RowItem): Company {
  const domain = str(r, "domain").toLowerCase();
  const employees = Number(r["employees"]);
  const whatsapp = opt(r, "companyWhatsapp");
  const x = opt(r, "companyX");
  const instagram = opt(r, "companyInstagram");
  return {
    id: `co-${domain || str(r, "id")}`,
    name: str(r, "company") || domain,
    domain,
    country: (str(r, "companyCountry") || str(r, "country")).toUpperCase(),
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
    country: (str(r, "country") || company.country).toUpperCase(),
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

/**
 * Rows to the slice of a campaign the follow-up rules read. `touch` sends are all dated at
 * `lastSentAt`, because only the latest send time is stored; the rules read the count and the last.
 * Suppressed rows are left out, so they can never come back as due.
 */
export function campaignFromRows(rows: RowItem[], now: Date): Campaign {
  const people: Person[] = [];
  const events: OutreachEvent[] = [];
  const replies: ReplyInsight[] = [];
  const meetings: Campaign["meetings"] = [];

  for (const r of rows) {
    if (r.status === "suppressed") continue;
    const person = rowToPerson(r);
    people.push(person);

    const channel: Channel = CHANNELS.has(str(r, "channel")) ? (str(r, "channel") as Channel) : "email";
    const lastSentAt = str(r, "lastSentAt");
    const touches = Math.max(Number(r["touch"]) || 0, lastSentAt ? 1 : 0);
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
  };
}
