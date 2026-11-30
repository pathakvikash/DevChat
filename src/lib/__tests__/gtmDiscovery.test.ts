import { describe, it, expect } from "vitest";
import {
  identityKey,
  mapCompany,
  mapRecord,
  normaliseCountry,
  normaliseDomain,
  parseEmployees,
  seenKeys,
  sift,
  siftCompanies,
} from "@/lib/gtm/discovery";
import type { RawPersonRecord, Segment } from "@/lib/gtm/types";

const segment: Segment = {
  id: "seg-1", label: "L", hypothesis: "H", priorFit: 0.5, market: "IN",
  filters: { industry: "Education" },
};
const markets = ["IN"];
const q = { perCompany: 2, limit: 10 };
const ids = (i: number) => `p-${i}`;

/** Overrides where `undefined` means "remove this field", not "set it to undefined". */
type Override = { [K in keyof RawPersonRecord]?: RawPersonRecord[K] | undefined };

const raw = (over: Override = {}): RawPersonRecord => {
  const merged: Record<string, unknown> = {
    first_name: "Priya", last_name: "Nair", title: "Founder",
    company_name: "Vidya Labs", company_domain: "vidyalabs.com", geo: "IN",
    linkedin_url: "https://linkedin.com/in/priya-nair-1",
    ...over,
  };
  for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
  return merged as RawPersonRecord;
};

describe("normalisers", () => {
  it("reads a country written as a word, and stays null for the unknown", () => {
    expect(normaliseCountry("India")).toBe("IN");
    expect(normaliseCountry("united kingdom")).toBe("GB");
    expect(normaliseCountry("gb")).toBe("GB");
    expect(normaliseCountry("Deutschland")).toBeNull();
  });

  it("normalises a domain so one company is one company", () => {
    expect(normaliseDomain("https://WWW.Vidya-Labs.com/careers?ref=x")).toBe("vidya-labs.com");
    expect(normaliseDomain("localhost")).toBe("");
  });

  it("reads an employee band, taking the low end", () => {
    expect(parseEmployees("11-50")).toBe(11);
    expect(parseEmployees("1,000+")).toBe(1000);
    expect(parseEmployees(undefined)).toBe(1);
  });
});

describe("mapRecord", () => {
  it("maps a well-formed vendor record", () => {
    const p = mapRecord(raw(), segment, "p1")!;
    expect(p.firstName).toBe("Priya");
    expect(p.company.domain).toBe("vidyalabs.com");
    expect(p.linkedinUrl).toBe("https://linkedin.com/in/priya-nair-1");
  });

  it("returns null rather than a person nobody can contact or dedupe", () => {
    expect(mapRecord(raw({ first_name: undefined }), segment, "p1")).toBeNull();
    expect(mapRecord(raw({ company_domain: "not a domain" }), segment, "p1")).toBeNull();
  });

  it("drops a LinkedIn company URL sitting in the personal profile field", () => {
    const p = mapRecord(raw({ linkedin_url: "https://linkedin.com/company/vidyalabs" }), segment, "p1")!;
    expect(p.linkedinUrl).toBeUndefined();
  });

  it("keeps the company's published WhatsApp on the company", () => {
    const p = mapRecord(
      raw({ company_social_links_other: ["https://t.me/x", "https://wa.me/919812345678"] }),
      segment, "p1",
    )!;
    expect(p.company.socials.whatsapp).toBe("919812345678");
    expect(p.handles.whatsapp).toBeUndefined();
  });

  it("keeps a genuinely personal WhatsApp on the person", () => {
    const p = mapRecord(raw({ person_whatsapp: "+919812345678" }), segment, "p1")!;
    expect(p.handles.whatsapp).toBe("+919812345678");
  });

  it("maps the published role address and keeps the size band", () => {
    const p = mapRecord(raw({ company_emails: ["hello@vidyalabs.com"], company_size: "11-50" }), segment, "p1")!;
    expect(p.company.roleEmail).toBe("hello@vidyalabs.com");
    expect(p.company.employees).toBe(11);
    expect(p.company.sizeBand).toBe("11-50");
  });

  it("keeps company socials on the company, not on the person", () => {
    const p = mapRecord(raw({ company_social_x: ["https://x.com/vidyalabs"] }), segment, "p1")!;
    expect(p.company.socials.x).toBe("https://x.com/vidyalabs");
    expect(p.handles.x).toBeUndefined();
  });
});

describe("sift", () => {
  it("drops the unmappable, the unreachable and the duplicated, and says so", () => {
    const raws: RawPersonRecord[] = [
      raw(),
      raw(), // exact duplicate
      { company_domain: "acme.com" }, // no name
      raw({ first_name: "Rohan", last_name: "Iyer", linkedin_url: undefined, company_domain: "orphan.com" }),
    ];
    const out = sift(raws, segment, q, new Set(), ids, markets);
    expect(out.people).toHaveLength(1);
    const reasons = Object.fromEntries(out.rejected.map((r) => [r.reason, r.count]));
    expect(reasons["duplicate"]).toBe(1);
    expect(reasons["unmappable"]).toBe(1);
    expect(reasons["no_identifier"]).toBe(1);
  });

  it("treats a person with only a company contact form as reachable", () => {
    const out = sift(
      [raw({ linkedin_url: undefined, company_web_forms: ["https://vidyalabs.com/contact"] })],
      segment, q, new Set(), ids, markets,
    );
    expect(out.people).toHaveLength(1);
  });

  it("respects identities seen earlier, so nobody is processed twice", () => {
    const seen = new Set([identityKey(mapRecord(raw(), segment, "x")!)]);
    const out = sift([raw()], segment, q, seen, ids, markets);
    expect(out.people).toHaveLength(0);
    expect(out.rejected[0]?.reason).toBe("duplicate");
  });

  it("caps how many people one company can contribute", () => {
    const raws = Array.from({ length: 6 }, (_, i) =>
      raw({ first_name: `Person${i}`, linkedin_url: `https://linkedin.com/in/p${i}` }));
    const out = sift(raws, segment, q, new Set(), ids, markets);
    expect(out.people).toHaveLength(2);
    expect(out.rejected.find((r) => r.reason === "company_cap")?.count).toBe(4);
  });

  it("stops at the limit rather than returning everything it was handed", () => {
    const raws = Array.from({ length: 40 }, (_, i) =>
      raw({ first_name: `P${i}`, company_domain: `co${i}.com`, linkedin_url: `https://linkedin.com/in/p${i}` }));
    expect(sift(raws, segment, { perCompany: 2, limit: 5 }, new Set(), ids, markets).people).toHaveLength(5);
  });

  it("rejects a foreign record even when it is the most contactable one", () => {
    const out = sift([raw({ geo: "GB", company_geo: "GB", email: "priya@vidyalabs.com" })], segment, q, new Set(), ids, markets);
    expect(out.people).toHaveLength(0);
    expect(out.rejected[0]?.reason).toBe("out_of_market");
  });

  it("accepts a market the caller lists", () => {
    const gb = raw({ geo: "GB", company_geo: "GB" });
    expect(sift([gb], segment, q, new Set(), ids, ["IN", "GB"]).people).toHaveLength(1);
  });
});

describe("identity", () => {
  it("identifies the same person by profile, then by name at employer", () => {
    const withUrl = mapRecord(raw(), segment, "a")!;
    const sameUrl = mapRecord(raw({ first_name: "P." }), segment, "b")!;
    expect(identityKey(withUrl)).toBe(identityKey(sameUrl));
    const noUrl = mapRecord(raw({ linkedin_url: undefined }), segment, "c")!;
    expect(identityKey(noUrl)).toBe("priya.nair@vidyalabs.com");
  });

  it("recognises the same person after a LinkedIn column is mapped, and the reverse", () => {
    const seenNoUrl = seenKeys([mapRecord(raw({ linkedin_url: undefined }), segment, "a")!]);
    expect(sift([raw()], segment, q, seenNoUrl, ids, markets).people).toHaveLength(0);

    const seenUrl = seenKeys([mapRecord(raw(), segment, "a")!]);
    expect(sift([raw({ linkedin_url: undefined })], segment, q, seenUrl, ids, markets).people).toHaveLength(0);
  });

  it("remembers a stored person under both keys", () => {
    const keys = seenKeys([mapRecord(raw(), segment, "a")!]);
    expect(keys.has("https://linkedin.com/in/priya-nair-1")).toBe(true);
    expect(keys.has("priya.nair@vidyalabs.com")).toBe(true);
  });
});

describe("companies", () => {
  it("needs a domain and carries source and signals", () => {
    expect(mapCompany({ name: "No site" }, segment, "c1", "registry")).toBeNull();
    const c = mapCompany({ name: "Northfield", domain: "https://northfield.edu", annual_fee: 150_000, geo: "IN" }, segment, "c1", "registry")!;
    expect(c.domain).toBe("northfield.edu");
    expect(c.signals?.annualFee).toBe(150_000);
    expect(c.source).toBe("registry");
  });

  it("sifts foreign and repeated companies out, with reasons", () => {
    const out = siftCompanies(
      [
        { name: "A", domain: "a.edu", geo: "IN" },
        { name: "A again", domain: "a.edu", geo: "IN" },
        { name: "B", domain: "b.edu", geo: "US" },
        { name: "no domain" },
      ],
      segment, 10, new Set(), "registry", (i) => `c-${i}`, markets,
    );
    expect(out.companies.map((c) => c.domain)).toEqual(["a.edu"]);
    expect(Object.fromEntries(out.rejected.map((r) => [r.reason, r.count]))).toEqual({
      unmappable: 1, out_of_market: 1, duplicate: 1,
    });
  });
});
