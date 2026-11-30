/** Deterministic fit scoring; `missing` reports partial data instead of punishing it. */
import type { Company, CompanyQualification, Segment } from "./types";

/** Normalised once here, so the scorers below can assume a clean shape. */
export interface QualifyTargets {
  minEmployees?: number;
  minEnrolment?: number;
  minAnnualFee?: number;
  /** Accreditation or affiliation the buyer must hold, e.g. ["IB", "CAIE"]. */
  boards?: string[];
  minMonthlyTraffic?: number;
  /** A chain or trust buys centrally: one deal, many sites. */
  preferGroups?: boolean;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[,_\s]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const list = (v: unknown): string[] | undefined => {
  const xs = Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(",") : [];
  const out = xs.map((s) => s.trim().toUpperCase()).filter(Boolean);
  return out.length ? out : undefined;
};

/** Never falls back to the search's `employees.min`: every candidate already cleared it. */
export function targetsFor(segment: Segment): QualifyTargets {
  const f = segment.filters;
  return {
    ...(num(f["min_headcount"]) !== undefined ? { minEmployees: num(f["min_headcount"])! } : {}),
    ...(num(f["min_enrolment"]) !== undefined ? { minEnrolment: num(f["min_enrolment"])! } : {}),
    ...(num(f["min_annual_fee"]) !== undefined ? { minAnnualFee: num(f["min_annual_fee"])! } : {}),
    ...(list(f["boards"]) ? { boards: list(f["boards"])! } : {}),
    ...(num(f["min_monthly_traffic"]) !== undefined ? { minMonthlyTraffic: num(f["min_monthly_traffic"])! } : {}),
    ...(f["prefer_groups"] === true || f["prefer_groups"] === "true" ? { preferGroups: true } : {}),
  };
}

/** One scorer: what it looks at, how much it is worth, and what it found. */
interface Scored {
  signal: string;
  detail: string;
  weight: number;
  /** true passed, false failed, null the data was not there. */
  verdict: boolean | null;
}

const BANDS = { strong: 0.7, possible: 0.4 } as const;

/** Weights are relative: ability to pay outranks size. */
export function qualify(company: Company, targets: QualifyTargets): CompanyQualification {
  const s = company.signals ?? {};
  const scored: Scored[] = [];

  const add = (
    signal: string,
    weight: number,
    value: number | string | undefined,
    detail: (v: never) => string,
    pass: (v: never) => boolean,
  ) => {
    if (value === undefined || value === "") {
      scored.push({ signal, detail: `No ${signal} published.`, weight, verdict: null });
      return;
    }
    scored.push({ signal, detail: detail(value as never), weight, verdict: pass(value as never) });
  };

  if (targets.minAnnualFee !== undefined) {
    add("annual fee", 0.3, s.annualFee,
      (v: number) => `Published fee ${v.toLocaleString("en-US")} against a ${targets.minAnnualFee!.toLocaleString("en-US")} bar.`,
      (v: number) => v >= targets.minAnnualFee!);
  }
  if (targets.minEnrolment !== undefined) {
    add("enrolment", 0.25, s.enrolment,
      (v: number) => `${v.toLocaleString("en-US")} students on roll, against ${targets.minEnrolment!.toLocaleString("en-US")}.`,
      (v: number) => v >= targets.minEnrolment!);
  }
  if (targets.boards?.length) {
    add("board", 0.2, s.board,
      (v: string) => `Affiliated to ${v}; targeting ${targets.boards!.join(", ")}.`,
      (v: string) => targets.boards!.includes(v.toUpperCase()));
  }
  if (targets.minEmployees !== undefined) {
    // Falls back to the company's own headcount when no source supplied a signal.
    const staff = s.headcount ?? (company.employees > 1 ? company.employees : undefined);
    add("headcount", 0.15, staff,
      (v: number) => `${v} staff, against a floor of ${targets.minEmployees}.`,
      (v: number) => v >= targets.minEmployees!);
  }
  if (targets.minMonthlyTraffic !== undefined) {
    add("web traffic", 0.1, s.monthlyTraffic?.visits,
      (v: number) => `${v.toLocaleString("en-US")} visits a month.`,
      (v: number) => v >= targets.minMonthlyTraffic!);
  }
  if (targets.preferGroups) {
    add("group", 0.15, s.group,
      (v: string) => `Part of ${v}: a central buyer covering several sites.`,
      () => true);
  }

  const knowable = scored.filter((x) => x.verdict !== null);
  const totalWeight = knowable.reduce((t, x) => t + x.weight, 0);
  const passedWeight = knowable.filter((x) => x.verdict).reduce((t, x) => t + x.weight, 0);
  const declaredWeight = scored.reduce((t, x) => t + x.weight, 0);

  const score = totalWeight > 0 ? Number((passedWeight / totalWeight).toFixed(2)) : 0;
  /** How much of what we wanted to know we actually know. */
  const coverage = declaredWeight > 0 ? totalWeight / declaredWeight : 0;

  /** Thin coverage caps the band rather than sinking the score: unmeasured is not weak. */
  const band: CompanyQualification["band"] =
    coverage < 0.5
      ? score >= BANDS.possible ? "possible" : "weak"
      : score >= BANDS.strong ? "strong"
        : score >= BANDS.possible ? "possible"
          : "weak";

  return {
    score,
    band,
    reasons: knowable.map(({ signal, detail, weight }) => ({ signal, detail, weight })),
    missing: scored.filter((x) => x.verdict === null).map((x) => x.signal),
  };
}

/** Best first, ties broken on name so two runs over the same data agree. */
export function rankCompanies(companies: Company[]): Company[] {
  return [...companies].sort(
    (a, b) => (b.qualification?.score ?? 0) - (a.qualification?.score ?? 0) || a.name.localeCompare(b.name),
  );
}
