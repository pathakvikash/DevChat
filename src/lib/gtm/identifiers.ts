/** Reachability decided from the data alone: scope, validity and phone class all count. */
import type { Channel, IdentifierReport, Person, ResolvedIdentifier } from "./types";

// Validation

export const isEmail = (v: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v) && !/\s/.test(v);

export const isPersonalLinkedIn = (v: string): boolean =>
  /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[^/\s?]+/i.test(v);

export const isE164 = (v: string): boolean => /^\+[1-9]\d{6,14}$/.test(v);

const isHandle = (v: string): boolean => /^@?[A-Za-z0-9._-]{2,30}$/.test(v);

// Phone classification

export type PhoneClass = "mobile" | "landline" | "switchboard" | "unknown";

/** IN and GB allocate mobile ranges; +1 portability makes "unknown" the honest answer. */
export function classifyPhone(e164: string): { cls: PhoneClass; why: string } {
  if (!isE164(e164)) return { cls: "unknown", why: "not a valid E.164 number" };

  // A trailing run of zeros is the near-universal shape of a main line.
  const switchboardish = /0{3}$/.test(e164);

  if (e164.startsWith("+91")) {
    const national = e164.slice(3);
    if (national.length === 10 && /^[6-9]/.test(national)) {
      return { cls: "mobile", why: "Indian mobile range (10 digits starting 6-9)" };
    }
    return {
      cls: switchboardish ? "switchboard" : "landline",
      why: "Indian number outside the mobile range",
    };
  }

  if (e164.startsWith("+44")) {
    const national = e164.slice(3);
    if (/^7[1-9]/.test(national)) return { cls: "mobile", why: "UK mobile range (07...)" };
    return {
      cls: switchboardish ? "switchboard" : "landline",
      why: "UK number outside the mobile range",
    };
  }

  if (e164.startsWith("+1")) {
    return {
      cls: switchboardish ? "switchboard" : "unknown",
      why: switchboardish
        ? "trailing zeros suggest a main line"
        : "North American numbering plan cannot distinguish mobile from landline",
    };
  }

  return {
    cls: switchboardish ? "switchboard" : "unknown",
    why: switchboardish
      ? "trailing zeros suggest a main line"
      : "no allocation rule known for this country code",
  };
}

// The resolver

/** Only `direct` reaches the person; `indirect` is real but must lose to direct. */
export function resolveIdentifiers(p: Person): IdentifierReport {
  const found: ResolvedIdentifier[] = [];

  const add = (
    channel: Channel,
    value: string | undefined,
    scope: ResolvedIdentifier["scope"],
    valid: (v: string) => boolean,
    invalidNote: string,
    note?: string,
  ) => {
    if (!value) return;
    if (!valid(value)) {
      found.push({ channel, value, scope, quality: "unusable", note: invalidNote });
      return;
    }
    found.push({
      channel,
      value,
      scope,
      quality: scope === "person" ? "direct" : "indirect",
      ...(note ? { note } : {}),
    });
  };

  const dialable = (v: string) => isE164(v) || /^\d{7,15}$/.test(v);
  const urlOrHandle = (v: string) => /^https?:\/\//.test(v) || isHandle(v);

  add("linkedin", p.linkedinUrl, "person", isPersonalLinkedIn, "not a personal LinkedIn profile URL");
  add("email", p.email, "person", isEmail, "malformed email address");
  add("whatsapp", p.handles.whatsapp, "person", dialable, "not a dialable number");
  add("x", p.handles.x, "person", isHandle, "not a usable handle");
  add("instagram", p.handles.instagram, "person", isHandle, "not a usable handle");

  // Company-scope fallbacks. Real, but they reach an organisation, not a human.
  add("x", p.company.socials.x, "company", urlOrHandle, "not a usable handle", "company account, not the person");
  add("instagram", p.company.socials.instagram, "company", urlOrHandle, "not a usable handle", "company account, not the person");
  add("whatsapp", p.company.socials.whatsapp, "company", dialable, "not a dialable number", "number the company published, not the person's");
  add("email", p.company.roleEmail, "company", isEmail, "malformed address", "published role address, reaches whoever reads it");
  add("webform", p.company.webFormUrl, "company", (v) => /^https?:\/\//.test(v), "not a usable URL", "goes to whoever reads the contact form");

  if (p.phone) {
    const { cls, why } = classifyPhone(p.phone);
    found.push({
      channel: "phone",
      value: p.phone,
      scope: "person",
      // A switchboard is not a contact, so it is unusable rather than indirect.
      quality: cls === "mobile" ? "direct" : cls === "switchboard" ? "unusable" : "indirect",
      note: `${cls}: ${why}`,
    });
  }

  const usable = found.filter((i) => i.quality !== "unusable");
  const present = [...new Set(usable.map((i) => i.channel))];
  const all: Channel[] = ["linkedin", "email", "phone", "whatsapp", "x", "instagram", "webform"];

  return {
    personId: p.id,
    identifiers: found,
    present,
    missing: all.filter((c) => !present.includes(c)),
  };
}

/** Channels that reach the person rather than their employer. The router prefers these. */
export function directChannels(report: IdentifierReport): Channel[] {
  return [...new Set(report.identifiers.filter((i) => i.quality === "direct").map((i) => i.channel))];
}
