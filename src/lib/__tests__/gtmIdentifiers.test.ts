import { describe, it, expect } from "vitest";
import {
  classifyPhone,
  directChannels,
  isE164,
  isEmail,
  isPersonalLinkedIn,
  resolveIdentifiers,
} from "@/lib/gtm/identifiers";
import type { Person } from "@/lib/gtm/types";

function person(over: Partial<Person> = {}): Person {
  return {
    id: "p1", segmentId: "seg-1", firstName: "Priya", lastName: "Nair", title: "Founder",
    country: "IN", handles: {},
    company: {
      id: "c1", name: "Vidya Labs", domain: "vidyalabs.com", country: "IN",
      employees: 40, industry: "Education", socials: {},
    },
    ...over,
  };
}

const find = (p: Person, channel: string) =>
  resolveIdentifiers(p).identifiers.find((i) => i.channel === channel);

describe("validation", () => {
  it("rejects a malformed email", () => {
    expect(isEmail("a.b@co.com")).toBe(true);
    expect(isEmail("a.b@co")).toBe(false);
    expect(isEmail("not an email")).toBe(false);
    expect(find(person({ email: "a.b@co" }), "email")?.quality).toBe("unusable");
  });

  it("insists a LinkedIn URL is a personal profile, not a company page", () => {
    expect(isPersonalLinkedIn("https://linkedin.com/in/priya-nair")).toBe(true);
    expect(isPersonalLinkedIn("https://linkedin.com/company/vidyalabs")).toBe(false);
    expect(isPersonalLinkedIn("https://in.linkedin.com/in/x")).toBe(true);
    expect(find(person({ linkedinUrl: "https://linkedin.com/company/vidyalabs" }), "linkedin")?.quality).toBe("unusable");
  });
});

describe("scope: reaching the person vs their employer", () => {
  it("marks a personal handle direct and a company account indirect", () => {
    expect(find(person({ handles: { x: "@priya22" } }), "x")?.quality).toBe("direct");

    const c = person({ company: { ...person().company, socials: { x: "https://x.com/vidyalabs" } } });
    const companyX = resolveIdentifiers(c).identifiers.find((i) => i.channel === "x" && i.scope === "company");
    expect(companyX?.quality).toBe("indirect");
  });

  it("treats a contact form as indirect", () => {
    const p = person({ company: { ...person().company, webFormUrl: "https://vidyalabs.com/contact" } });
    expect(find(p, "webform")?.scope).toBe("company");
    expect(find(p, "webform")?.quality).toBe("indirect");
    expect(resolveIdentifiers(p).present).toContain("webform");
  });

  it("lists only the channels that reach the person as direct", () => {
    const p = person({
      linkedinUrl: "https://linkedin.com/in/priya-nair",
      company: { ...person().company, socials: { x: "https://x.com/vidyalabs" }, webFormUrl: "https://vidyalabs.com/contact" },
    });
    expect(directChannels(resolveIdentifiers(p))).toEqual(["linkedin"]);
  });

  it("marks the company's published WhatsApp indirect", () => {
    const p = person({ company: { ...person().company, socials: { whatsapp: "+919812345678" } } });
    const wa = resolveIdentifiers(p).identifiers.find((i) => i.channel === "whatsapp");
    expect(wa?.scope).toBe("company");
    expect(wa?.quality).toBe("indirect");
    expect(directChannels(resolveIdentifiers(p))).not.toContain("whatsapp");
  });
});

describe("phone classification", () => {
  it("recognises an Indian mobile and landline", () => {
    expect(classifyPhone("+919812345678").cls).toBe("mobile");
    expect(classifyPhone("+912212345678").cls).toBe("landline");
  });

  it("recognises UK mobile and switchboard numbers", () => {
    expect(classifyPhone("+447700900123").cls).toBe("mobile");
    expect(classifyPhone("+442079460000").cls).toBe("switchboard");
  });

  it("admits it cannot tell for a North American number", () => {
    const r = classifyPhone("+14155551234");
    expect(r.cls).toBe("unknown");
    expect(r.why).toMatch(/cannot distinguish/);
  });

  it("spots a switchboard by its trailing zeros, and marks it unusable", () => {
    expect(classifyPhone("+912212340000").cls).toBe("switchboard");
    expect(find(person({ phone: "+912212340000" }), "phone")?.quality).toBe("unusable");
    expect(resolveIdentifiers(person({ phone: "+912212340000" })).present).not.toContain("phone");
  });

  it("rejects anything that is not E.164", () => {
    expect(isE164("+919812345678")).toBe(true);
    expect(isE164("9812345678")).toBe(false);
    expect(classifyPhone("0987654321").cls).toBe("unknown");
  });

  it("marks a mobile direct, and explains every number", () => {
    expect(find(person({ phone: "+919812345678" }), "phone")?.quality).toBe("direct");
    for (const n of ["+919812345678", "+912212345678", "+14155551234", "+447700900123"]) {
      expect(find(person({ phone: n }), "phone")?.note).toBeTruthy();
    }
  });
});
