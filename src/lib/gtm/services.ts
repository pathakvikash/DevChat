/** Pure, auditable, identical across runs. Compliance, suppression, routing and scoring are code. */
import { normaliseCountry, normaliseDomain } from "./discovery";
import { directChannels } from "./identifiers";
import type {
  Channel,
  ChannelPlan,
  ComplianceDecision,
  IdentifierReport,
  Person,
  ReplyInsight,
  Segment,
  SegmentScore,
} from "./types";

/** LinkedIn's cap is LinkedIn's: exceeding it restricts the user's own account. */
export const DAILY_CAPS: Record<string, number> = {
  linkedin: 8,
  email: 40,
  whatsapp: 5,
  x: 10,
  instagram: 5,
  webform: 10,
  phone: 0,
};

/** Countries where GDPR/UK-GDPR applies and cold contact needs a lawful basis. */
export const GDPR_COUNTRIES = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV",
  "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB",
]);

// Suppression

const lc = (s: string) => s.trim().toLowerCase();

/** LinkedIn URLs compare without scheme, www or country prefix, query, fragment or trailing slash. */
const normLinkedIn = (s: string): string =>
  lc(s).replace(/^https?:\/\//, "").replace(/^([a-z]{2,3}\.)?linkedin\.com/, "linkedin.com").replace(/[?#].*$/, "").replace(/\/+$/, "");
const isLinkedInRef = (s: string) => /^(https?:\/\/)?([a-z]{2,3}\.)?linkedin\.com\//i.test(s.trim());

/** "eu.acme.com" -> ["eu.acme.com", "acme.com"]: a block on a company covers its subdomains. */
function domainChain(domain: string): string[] {
  const d = normaliseDomain(domain);
  if (!d) return [];
  const parts = d.split(".");
  return parts.slice(0, Math.max(1, parts.length - 1)).map((_, i) => parts.slice(i).join("."));
}
const FREE_MAIL = new Set(["gmail.com", "outlook.com", "yahoo.com", "hotmail.com", "icloud.com", "proton.me"]);
const emailDomain =(email: string) => email.split("@")[1] ?? "";

/** One free-text token as the key it is stored under, or "" when it is nothing usable. */
function tokenKey(raw: string): string {
  const t = raw.trim().replace(/^<|>$/g, "").replace(/^mailto:/i, "").replace(/[.,;>]+$/, "").replace(/^@/, "");
  if (!t) return "";
  if (isLinkedInRef(t)) return normLinkedIn(t);
  if (t.includes("@")) return lc(t);
  return normaliseDomain(t) || lc(t);
}

/**
 * Lower-cased emails, domains and LinkedIn URLs from free text, plus rows already marked
 * suppressed or replied. A reply ends the sequence, so it is suppression too.
 */
export function suppressionSet(
  lines: string,
  rows: { email?: string; domain?: string; linkedinUrl?: string; status: string }[],
): Set<string> {
  const set = new Set<string>();
  for (const token of lines.split(/[\s,;]+/)) {
    const k = tokenKey(token);
    if (k) set.add(k);
  }
  for (const r of rows) {
    const status = lc(r.status);
    if (status !== "suppressed" && status !== "replied") continue;
    if (r.email) set.add(lc(r.email));
    // A free-mail "company domain" would suppress every gmail user: only the person's own email counts there.
    const domain = r.domain ? normaliseDomain(r.domain) || lc(r.domain) : "";
    if (domain && !FREE_MAIL.has(domain)) set.add(domain);
    if (r.linkedinUrl) set.add(normLinkedIn(r.linkedinUrl));
  }
  return set;
}

/** Matches the person's or the company's role email, its domain and parents, the company domain and parents, or the LinkedIn URL. */
export function isSuppressed(p: Person, s: Set<string>): boolean {
  for (const email of [p.email, p.company.roleEmail]) {
    if (!email) continue;
    if (s.has(lc(email)) || domainChain(emailDomain(email)).some((d) => s.has(d))) return true;
  }
  if (p.company.domain && domainChain(p.company.domain).some((d) => s.has(d))) return true;
  return !!p.linkedinUrl && s.has(normLinkedIn(p.linkedinUrl));
}

// Compliance gate. Never a model: which rule stopped a message must be showable later.

const ROLE_EMAIL = /^(info|hello|contact|sales|team|support|enquiries|admin)@/i;

/** In the EU/UK, or where the country is unknown, only a published role address may be written to. */
export function emailTarget(p: Person): string | undefined {
  const country = normaliseCountry(p.country) ?? "";
  if (!country || GDPR_COUNTRIES.has(country)) return [p.email, p.company.roleEmail].find((v) => !!v && ROLE_EMAIL.test(v));
  return p.email || p.company.roleEmail;
}

/** Where a message on this channel goes: the address, profile or form the screen approved. Never the person's own email when it did not. */
export function targetFor(p: Person, channel: Channel): string | undefined {
  switch (channel) {
    case "email": return emailTarget(p);
    case "linkedin": return p.linkedinUrl;
    case "webform": return p.company.webFormUrl;
    case "whatsapp": return p.handles.whatsapp ?? p.company.socials.whatsapp;
    case "x": return p.handles.x ?? p.company.socials.x;
    case "instagram": return p.handles.instagram ?? p.company.socials.instagram;
    case "phone": return p.phone;
  }
}

export const COMPLIANCE_RULES_VERSION = "2026.11-eu-v1";

export interface ComplianceContext {
  suppressed: Set<string>;
  alreadyContacted: Set<string>;
  now: string;
}

export function screen(person: Person, channel: Channel, ctx: ComplianceContext): ComplianceDecision {
  const base = {
    personId: person.id,
    channel,
    rule: COMPLIANCE_RULES_VERSION,
    decidedAt: ctx.now,
  };
  const deny = (code: ComplianceDecision["code"], reason: string): ComplianceDecision => ({
    ...base,
    allowed: false,
    code,
    reason,
  });

  if (isSuppressed(person, ctx.suppressed)) return deny("suppressed", "On the suppression list.");
  if (ctx.alreadyContacted.has(`${person.id}:${channel}`)) {
    return deny("already_contacted", "Already contacted on this channel.");
  }

  // Never automated, whatever the number's status.
  if (channel === "phone") {
    if (!person.phone) return deny("no_identifier", "No phone number held.");
    return deny("no_automated_dialing", "Phone is surfaced for you to call, never dialled automatically.");
  }

  // GDPR: a scraped record gives no lawful basis, so social channels are refused.
  // A missing or unrecognised country fails closed: the rule cannot be shown not to apply.
  const country = normaliseCountry(person.country) ?? "";
  if (!country || GDPR_COUNTRIES.has(country)) {
    if (channel === "email") {
      // Role addresses land in either column; the one approved is the one the message goes to (`targetFor`).
      const role = emailTarget(person);
      if (role) return { ...base, allowed: true, code: "ok", reason: `Permitted via the published role address ${role}.` };
      if (!person.email) return deny("no_identifier", "No email held.");
      return deny("gdpr_no_lawful_basis", "EU/UK individual: no lawful basis for cold contact from a purchased record.");
    }
    if (channel !== "webform") {
      return deny("gdpr_no_lawful_basis", "EU/UK individual: social outreach has no lawful basis here.");
    }
  }

  // Presence includes company-scope routes; the router still prefers anything direct.
  const has: Record<Channel, boolean> = {
    linkedin: !!person.linkedinUrl,
    email: !!person.email || !!person.company.roleEmail,
    phone: !!person.phone,
    whatsapp: !!person.handles.whatsapp || !!person.company.socials.whatsapp,
    x: !!person.handles.x || !!person.company.socials.x,
    instagram: !!person.handles.instagram || !!person.company.socials.instagram,
    webform: !!person.company.webFormUrl,
  };
  if (!has[channel]) return deny("no_identifier", `No ${channel} identifier held.`);

  return { ...base, allowed: true, code: "ok", reason: "Permitted." };
}

// Channel router: a fixed order over whatever survived compliance.

/** LinkedIn first (free identifier, best response), then email, socials, web form. */
const PREFERENCE: Channel[] = ["linkedin", "email", "whatsapp", "x", "instagram", "webform"];

/** Channels we draft for but hand to a human. Automating these risks the user's account. */
const ASSISTED: ReadonlySet<Channel> = new Set<Channel>(["linkedin", "whatsapp", "x", "instagram", "webform"]);

export function route(
  person: Person,
  decisions: ComplianceDecision[],
  sentToday: Partial<Record<Channel, number>>,
  report?: IdentifierReport,
): ChannelPlan {
  const rejected: ChannelPlan["rejected"] = [];
  const byChannel = new Map(decisions.map((d) => [d.channel, d]));
  const direct = new Set(report ? directChannels(report) : PREFERENCE);
  // Must hold a usable company-scope identifier; "not direct" also matches missing ones.
  const viaCompany = new Set(
    report
      ? report.identifiers.filter((i) => i.scope === "company" && i.quality !== "unusable").map((i) => i.channel)
      : PREFERENCE,
  );

  const consider = (channel: Channel, scope: "person" | "company"): ChannelPlan | null => {
    const decision = byChannel.get(channel);
    if (!decision) { rejected.push({ channel, why: "not screened" }); return null; }
    if (!decision.allowed) { rejected.push({ channel, why: decision.reason }); return null; }

    const cap = DAILY_CAPS[channel] ?? 0;
    if ((sentToday[channel] ?? 0) >= cap) {
      rejected.push({ channel, why: `daily cap reached (${cap}/day)` });
      return null;
    }

    const assisted = ASSISTED.has(channel);
    return {
      personId: person.id,
      chosen: channel,
      action: assisted ? "assist" : "send",
      rationale:
        scope === "company"
          ? `${channel}: no way to reach ${person.firstName} directly, so this goes to the company: lower odds, but it is a real route.`
          : assisted
            ? `${channel}: drafted for you to send, which keeps your account out of automation detection.`
            : `${channel}: cheapest automated channel available for this person.`,
      rejected,
    };
  };

  // Two passes: reaching the person beats reaching their employer, however cheap.
  for (const channel of PREFERENCE) {
    if (!direct.has(channel)) continue;
    const plan = consider(channel, "person");
    if (plan) return plan;
  }
  for (const channel of PREFERENCE) {
    if (direct.has(channel) || !viaCompany.has(channel)) continue;
    const plan = consider(channel, "company");
    if (plan) return plan;
  }

  // Nothing to send on. A phone number is still worth handing over.
  const phone = byChannel.get("phone");
  if (person.phone && phone && !phone.allowed && phone.code === "no_automated_dialing") {
    return {
      personId: person.id,
      chosen: "phone",
      action: "surface",
      rationale: "No messaging channel available, but we hold a number: yours to call if they look worth it.",
      rejected,
    };
  }

  return { personId: person.id, chosen: null, action: "skip", rationale: "No permitted channel.", rejected };
}

// Evidence ledger: counting.

export function scoreSegments(
  segments: Segment[],
  people: Person[],
  plans: ChannelPlan[],
  events: { personId: string; state: string }[],
  replies: ReplyInsight[],
): SegmentScore[] {
  const planOf = new Map(plans.map((p) => [p.personId, p]));

  return segments.map((segment) => {
    const own = people.filter((p) => p.segmentId === segment.id);
    const ownIds = new Set(own.map((p) => p.id));
    const ownPlans = own.map((p) => planOf.get(p.id)).filter(Boolean) as ChannelPlan[];
    const segReplies = replies.filter((r) => r.segmentId === segment.id);

    const sent = events.filter((e) => ownIds.has(e.personId) && e.state === "sent").length;
    const supports = segReplies.filter((r) => r.hypothesisVerdict === "supports").length;
    const undermines = segReplies.filter((r) => r.hypothesisVerdict === "undermines").length;

    return {
      segmentId: segment.id,
      label: segment.label,
      hypothesis: segment.hypothesis,
      prospects: own.length,
      reachable: ownPlans.filter((p) => p.action === "send" || p.action === "assist").length,
      blocked: ownPlans.filter((p) => p.action === "skip").length,
      sent,
      replies: segReplies.length,
      supports,
      undermines,
      hot: segReplies.filter((r) => r.hot).length,
      verdict: verdictFor(sent, segReplies.length, supports, undermines),
    };
  });
}

/** Deliberately reluctant: a verdict off three sends is noise dressed as a finding. */
function verdictFor(sent: number, replies: number, supports: number, undermines: number): SegmentScore["verdict"] {
  if (sent < 10) return "too_early";
  if (supports >= 2 && supports > undermines) return "promising";
  if (replies >= 5 && supports === 0) return "dead";
  if (sent >= 25 && replies === 0) return "dead";
  return "too_early";
}
