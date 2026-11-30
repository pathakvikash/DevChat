/** GTM rule types: the domain only. No database, no network, no model. */

/** ISO 3166-1 alpha-2. */
export type CountryCode = string;

/** `phone` is listed but only ever surfaced, never dialled. */
export type Channel = "linkedin" | "email" | "whatsapp" | "x" | "instagram" | "webform" | "phone";

export interface Segment {
  id: string;
  label: string;
  /** Falsifiable claim: why this group would buy. */
  hypothesis: string;
  priorFit: number;
  /** Loose filters; read through `targetsFor` and never trusted blind. */
  filters: Record<string, unknown>;
  market: CountryCode;
}

export interface CompanySignals {
  monthlyTraffic?: { visits: number; changePct: number };
  headcount?: number;
  enrolment?: number;
  annualFee?: number;
  board?: string;
  group?: string;
  extra?: Record<string, string | number>;
}

/** Every point names the signal that produced it. */
export interface CompanyQualification {
  /** 0..1, a weighted sum of the reasons below. */
  score: number;
  band: "strong" | "possible" | "weak";
  reasons: { signal: string; detail: string; weight: number }[];
  /** Signals the qualifier wanted and did not get. */
  missing: string[];
}

export interface Company {
  id: string;
  name: string;
  domain: string;
  country: CountryCode;
  employees: number;
  industry: string;
  /** `whatsapp` lives here: a company publishes a number, not a personal route. */
  socials: Partial<Record<"x" | "instagram" | "facebook" | "youtube" | "linkedin" | "whatsapp", string>>;
  webFormUrl?: string;
  roleEmail?: string;
  sizeBand?: string;
  segmentId?: string;
  description?: string;
  source?: string;
  signals?: CompanySignals;
  qualification?: CompanyQualification;
}

export interface Person {
  id: string;
  segmentId: string;
  firstName: string;
  lastName: string;
  title: string;
  company: Company;
  country: CountryCode;
  linkedinUrl?: string;
  email?: string;
  emailStatus?: "valid" | "catch_all" | "catch_all_valid";
  /** E.164. */
  phone?: string;
  handles: Partial<Record<"x" | "instagram" | "whatsapp", string>>;
}

/** `scope` matters: a company account is real, but must lose to anything direct. */
export interface ResolvedIdentifier {
  channel: Channel;
  value: string;
  scope: "person" | "company";
  /** direct reaches them, indirect reaches their employer, unusable is malformed. */
  quality: "direct" | "indirect" | "unusable";
  note?: string;
}

export interface IdentifierReport {
  personId: string;
  identifiers: ResolvedIdentifier[];
  present: Channel[];
  missing: Channel[];
}

/** An auditable yes/no. Never produced by a model. */
export interface ComplianceDecision {
  personId: string;
  channel: Channel;
  allowed: boolean;
  code:
    | "ok"
    | "no_automated_dialing"
    | "gdpr_no_lawful_basis"
    | "suppressed"
    | "already_contacted"
    | "no_identifier";
  reason: string;
  /** The rule version that produced this, so an old decision stays explicable. */
  rule: string;
  decidedAt: string;
}

/** The router's output: one channel, or none, with the losers recorded. */
export interface ChannelPlan {
  personId: string;
  chosen: Channel | null;
  /** `surface` means show a human; never automate. */
  action: "send" | "assist" | "surface" | "skip";
  rationale: string;
  rejected: { channel: Channel; why: string }[];
}

export type OutreachState =
  | "planned"
  | "blocked"
  | "queued"
  | "sent"
  | "opened"
  | "replied"
  | "bounced"
  | "booked";

export interface OutreachEvent {
  id: string;
  personId: string;
  segmentId: string;
  channel: Channel;
  state: OutreachState;
  at: string;
  detail?: string;
  /** 1 for the first message, 2+ for follow-ups. */
  touch?: number;
}

/** A reply read as evidence for or against a segment's hypothesis. */
export interface ReplyInsight {
  personId: string;
  segmentId: string;
  hypothesisVerdict: "supports" | "undermines" | "neutral";
  hot: boolean;
  at: string;
}

export interface SegmentScore {
  segmentId: string;
  label: string;
  hypothesis: string;
  prospects: number;
  reachable: number;
  blocked: number;
  sent: number;
  replies: number;
  supports: number;
  undermines: number;
  hot: number;
  /** null never occurs today; kept so callers can treat "no verdict" as a value. */
  verdict: "too_early" | "promising" | "dead" | null;
}

/** The slice of a campaign the follow-up rules read. */
export interface Campaign {
  id: string;
  createdAt: string;
  segments: Segment[];
  people: Person[];
  events: OutreachEvent[];
  replies: ReplyInsight[];
  meetings: { personId: string }[];
  drafts: { personId: string; body: string }[];
}

/** Vendor field names kept verbatim. All optional. */
export interface RawPersonRecord {
  first_name?: string;
  last_name?: string;
  title?: string;
  headline?: string;
  linkedin_url?: string;
  /** Person location, ISO 3166-1 alpha-2. */
  geo?: string;
  follower_count?: number;

  company_name?: string;
  company_domain?: string;
  company_size?: string;
  company_geo?: string;
  company_industry?: string;
  company_founded?: number;

  company_social_x?: string[];
  company_social_instagram_urls?: string[];
  company_social_facebook?: string[];
  company_social_youtube_urls?: string[];
  company_social_linkedin?: string;
  company_social_links_other?: string[];
  company_web_forms?: string[];
  company_emails?: string[];

  person_x?: string;
  person_instagram?: string;
  person_whatsapp?: string;

  email?: string;
  email_status?: string;
  phone?: string;
}

export interface RawCompanyRecord {
  name?: string;
  domain?: string;
  description?: string;
  geo?: string;
  industry?: string;
  company_size?: string;
  employee_count?: number;

  monthly_visits?: number;
  monthly_visits_change_pct?: number;

  enrolment?: number;
  annual_fee?: number;
  board?: string;
  group_name?: string;

  social_x?: string[];
  social_instagram_urls?: string[];
  social_facebook?: string[];
  social_youtube_urls?: string[];
  social_linkedin?: string;
  social_links_other?: string[];
  web_forms?: string[];
  emails?: string[];

  extra?: Record<string, string | number>;
}
