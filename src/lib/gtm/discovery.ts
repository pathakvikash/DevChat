/** Mapping, sifting and dedup: the pure half of discovery, where the bugs live. */
import { isCollectable, isOperatingMarket } from "./market";
import type {
  Company,
  CompanySignals,
  Person,
  RawCompanyRecord,
  RawPersonRecord,
  Segment,
} from "./types";

/** The two knobs `sift` reads from a query. */
export interface SiftQuery {
  /** Cap per company, so one large employer cannot fill a whole segment. */
  perCompany: number;
  limit: number;
}

/** A handful of names a model reaches for instead of the code. */
const COUNTRY_ALIASES: Record<string, string> = {
  india: "IN", "united states": "US", usa: "US", us: "US", uk: "GB",
  "united kingdom": "GB", germany: "DE", singapore: "SG", uae: "AE",
  "united arab emirates": "AE", australia: "AU", canada: "CA",
};

/** Null, not a default, for unrecognised input: a fallback would launder foreign records. */
export function normaliseCountry(v: unknown): string | null {
  const s = String(v ?? "").trim();
  // Aliases first: "UK" is not an ISO code, "GB" is.
  const alias = COUNTRY_ALIASES[s.toLowerCase()];
  if (alias) return alias;
  return /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : null;
}

const clean = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();

/** Strips protocol, www, path and port, so one company is one company. */
export function normaliseDomain(v: unknown): string {
  let s = clean(v).toLowerCase();
  if (!s) return "";
  s = s.replace(/^https?:\/\//, "").replace(/^www\./, "");
  s = s.split("/")[0]!.split("?")[0]!.split(":")[0]!;
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : "";
}

/** Vendors report size as "11-50", "1000+", or a bare number. Take the low end. */
export function parseEmployees(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(1, Math.round(v));
  const m = /(\d[\d,]*)/.exec(clean(v));
  return m ? Math.max(1, Number(m[1]!.replace(/,/g, ""))) : 1;
}

const isLinkedInProfile = (v: unknown): boolean =>
  typeof v === "string" && /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\//i.test(v);

const isEmailStatus = (v: string): v is NonNullable<Person["emailStatus"]> =>
  v === "valid" || v === "catch_all" || v === "catch_all_valid";

const firstUrl = (xs?: string[]): string | undefined =>
  xs?.map((s) => clean(s)).find((s) => /^https?:\/\//i.test(s));

const pickUrl = (key: string, xs?: string[]) => {
  const u = firstUrl(xs);
  return u ? { [key]: u } : {};
};

const firstEmail = (xs?: string[]): string | undefined =>
  xs?.map((s) => clean(s)).find((s) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s));

function findWhatsApp(links?: string[]): string | undefined {
  const hit = links?.find((l) => /wa\.me|whatsapp/i.test(l));
  if (!hit) return undefined;
  const digits = /(\+?\d[\d\s-]{7,})/.exec(hit)?.[1];
  return digits ? digits.replace(/[\s-]/g, "") : hit;
}

/** Null rather than a half-populated person we could neither write to nor deduplicate. */
export function mapRecord(raw: RawPersonRecord, segment: Segment, id: string): Person | null {
  const firstName = clean(raw.first_name);
  const lastName = clean(raw.last_name);
  const domain = normaliseDomain(raw.company_domain);

  // A person needs a name and an employer. Everything else is optional.
  if (!firstName || !domain) return null;

  const company: Company = {
    id: `co-${domain}`,
    name: clean(raw.company_name) || domain,
    domain,
    country: normaliseCountry(raw.company_geo ?? raw.geo) ?? normaliseCountry(segment.market) ?? "",
    employees: parseEmployees(raw.company_size),
    industry: clean(raw.company_industry) || String(segment.filters["industry"] ?? "Unknown"),
    socials: {
      ...pickUrl("x", raw.company_social_x),
      ...pickUrl("instagram", raw.company_social_instagram_urls),
      ...pickUrl("facebook", raw.company_social_facebook),
      ...pickUrl("youtube", raw.company_social_youtube_urls),
      ...(raw.company_social_linkedin ? { linkedin: raw.company_social_linkedin } : {}),
      // From the company's own link bag, so it stays on the company.
      ...(findWhatsApp(raw.company_social_links_other)
        ? { whatsapp: findWhatsApp(raw.company_social_links_other)! }
        : {}),
    },
    ...(firstEmail(raw.company_emails) ? { roleEmail: firstEmail(raw.company_emails)! } : {}),
    ...(clean(raw.company_size) ? { sizeBand: clean(raw.company_size) } : {}),
    ...(firstUrl(raw.company_web_forms) ? { webFormUrl: firstUrl(raw.company_web_forms)! } : {}),
  };

  return {
    id,
    segmentId: segment.id,
    firstName,
    lastName: lastName || "",
    title: clean(raw.title) || clean(raw.headline) || "Unknown",
    company,
    // An unstated person country means "wherever they work", not a home market.
    country: normaliseCountry(raw.geo) ?? company.country,
    ...(isLinkedInProfile(raw.linkedin_url) ? { linkedinUrl: raw.linkedin_url! } : {}),
    ...(raw.email ? { email: raw.email } : {}),
    ...(raw.email_status && isEmailStatus(raw.email_status) ? { emailStatus: raw.email_status } : {}),
    ...(raw.phone ? { phone: raw.phone } : {}),
    handles: {
      ...(raw.person_x ? { x: raw.person_x } : {}),
      ...(raw.person_instagram ? { instagram: raw.person_instagram } : {}),
      // Only a genuinely personal number: a published one belongs on the company.
      ...(raw.person_whatsapp ? { whatsapp: raw.person_whatsapp } : {}),
    },
  };
}

/** The bar is one usable identifier. */
function isUsable(p: Person): boolean {
  const hasSomething =
    !!p.linkedinUrl || !!p.email || !!p.company.webFormUrl || !!p.company.roleEmail ||
    !!p.handles.x || !!p.handles.instagram || !!p.handles.whatsapp ||
    !!p.company.socials.whatsapp;
  return hasSomething && p.firstName.length > 1;
}

/** Both axes: a single key changes axis the moment a CSV column becomes mapped. */
export function identityKeys(p: Person): { li: string | null; name: string } {
  return {
    li: p.linkedinUrl ? p.linkedinUrl.toLowerCase().replace(/\/+$/, "") : null,
    name: `${p.firstName}.${p.lastName}@${p.company.domain}`.toLowerCase(),
  };
}

/** Single key: the profile URL if there is one, else name at employer. Prefer `identityKeys`. */
export function identityKey(p: Person): string {
  const k = identityKeys(p);
  return k.li ?? k.name;
}

/** Every key a stored person should be remembered under. */
export function seenKeys(people: Person[]): Set<string> {
  const set = new Set<string>();
  for (const p of people) {
    const k = identityKeys(p);
    if (k.li) set.add(k.li);
    set.add(k.name);
  }
  return set;
}

export interface SiftResult {
  people: Person[];
  rejected: {
    reason: "unmappable" | "out_of_market" | "no_identifier" | "duplicate" | "company_cap";
    count: number;
  }[];
}

/** Records to prospects in one pass, reporting what it dropped and why. */
export function sift(
  raws: RawPersonRecord[],
  segment: Segment,
  query: SiftQuery,
  seen: ReadonlySet<string>,
  idFor: (i: number) => string,
  markets: string[],
): SiftResult {
  const counts = { unmappable: 0, out_of_market: 0, no_identifier: 0, duplicate: 0, company_cap: 0 };
  const perCompany = new Map<string, number>();
  const local = new Set<string>();
  const people: Person[] = [];

  for (const [i, raw] of raws.entries()) {
    if (people.length >= query.limit) break;

    const person = mapRecord(raw, segment, idFor(i));
    if (!person) { counts.unmappable++; continue; }

    // Before the usability check: a foreign record with a good email is the expensive one.
    if (!isCollectable(person.company.country, person.country, markets)) {
      counts.out_of_market++;
      continue;
    }

    if (!isUsable(person)) { counts.no_identifier++; continue; }

    // Matched on either axis: the same URL, or the same person at the same employer.
    const keys = identityKeys(person);
    const known = (k: string) => seen.has(k) || local.has(k);
    if ((keys.li && known(keys.li)) || known(keys.name)) { counts.duplicate++; continue; }

    const n = perCompany.get(person.company.domain) ?? 0;
    if (n >= query.perCompany) { counts.company_cap++; continue; }

    perCompany.set(person.company.domain, n + 1);
    if (keys.li) local.add(keys.li);
    local.add(keys.name);
    people.push(person);
  }

  return {
    people,
    rejected: Object.entries(counts)
      .filter(([, c]) => c > 0)
      .map(([reason, count]) => ({ reason: reason as SiftResult["rejected"][number]["reason"], count })),
  };
}

/** A domain is required: it is the only identity dedup and cross-source merging have. */
export function mapCompany(raw: RawCompanyRecord, segment: Segment, id: string, source: string): Company | null {
  const domain = normaliseDomain(raw.domain);
  if (!domain) return null;

  const signals: CompanySignals = {
    ...(raw.monthly_visits
      ? { monthlyTraffic: { visits: raw.monthly_visits, changePct: raw.monthly_visits_change_pct ?? 0 } }
      : {}),
    ...(raw.employee_count ? { headcount: raw.employee_count } : {}),
    ...(raw.enrolment ? { enrolment: raw.enrolment } : {}),
    ...(raw.annual_fee ? { annualFee: raw.annual_fee } : {}),
    ...(clean(raw.board) ? { board: clean(raw.board) } : {}),
    ...(clean(raw.group_name) ? { group: clean(raw.group_name) } : {}),
    ...(raw.extra && Object.keys(raw.extra).length ? { extra: raw.extra } : {}),
  };

  return {
    id: id || `co-${domain}`,
    name: clean(raw.name) || domain,
    domain,
    country: normaliseCountry(raw.geo) ?? normaliseCountry(segment.market) ?? "",
    employees: raw.employee_count ?? parseEmployees(raw.company_size),
    industry: clean(raw.industry) || String(segment.filters["industry"] ?? "Unknown"),
    segmentId: segment.id,
    source,
    ...(clean(raw.description) ? { description: clean(raw.description) } : {}),
    ...(Object.keys(signals).length ? { signals } : {}),
    ...(clean(raw.company_size) ? { sizeBand: clean(raw.company_size) } : {}),
    socials: {
      ...pickUrl("x", raw.social_x),
      ...pickUrl("instagram", raw.social_instagram_urls),
      ...pickUrl("facebook", raw.social_facebook),
      ...pickUrl("youtube", raw.social_youtube_urls),
      ...(raw.social_linkedin ? { linkedin: raw.social_linkedin } : {}),
      ...(findWhatsApp(raw.social_links_other) ? { whatsapp: findWhatsApp(raw.social_links_other)! } : {}),
    },
    ...(firstEmail(raw.emails) ? { roleEmail: firstEmail(raw.emails)! } : {}),
    ...(firstUrl(raw.web_forms) ? { webFormUrl: firstUrl(raw.web_forms)! } : {}),
  };
}

export interface CompanySiftResult {
  companies: Company[];
  rejected: { reason: "unmappable" | "out_of_market" | "duplicate"; count: number }[];
}

/** No usability bar: `qualify` is the real filter. */
export function siftCompanies(
  raws: RawCompanyRecord[],
  segment: Segment,
  limit: number,
  seenDomains: ReadonlySet<string>,
  source: string,
  idFor: (i: number) => string,
  markets: string[],
): CompanySiftResult {
  const counts = { unmappable: 0, out_of_market: 0, duplicate: 0 };
  const local = new Set<string>();
  const companies: Company[] = [];

  for (const [i, raw] of raws.entries()) {
    if (companies.length >= limit) break;
    const company = mapCompany(raw, segment, idFor(i), source);
    if (!company) { counts.unmappable++; continue; }
    // A company's own country is the whole check here: there is no person yet.
    if (!isOperatingMarket(company.country, markets)) { counts.out_of_market++; continue; }
    if (seenDomains.has(company.domain) || local.has(company.domain)) { counts.duplicate++; continue; }
    local.add(company.domain);
    companies.push(company);
  }

  return {
    companies,
    rejected: (Object.entries(counts) as [keyof typeof counts, number][])
      .filter(([, n]) => n > 0)
      .map(([reason, count]) => ({ reason, count })),
  };
}
