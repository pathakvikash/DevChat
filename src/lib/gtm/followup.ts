/** Who is due a second touch, and why everyone else is not. Arithmetic, never a model. */
import type { Campaign, Channel, OutreachEvent, Person } from "./types";

export interface FollowUpPolicy {
  /** Counting the first message. 3 means one send and two follow-ups. */
  maxTouches: number;
  /** Days to wait before touch 2, touch 3, and so on. Index 0 gates touch 2. */
  waitDays: number[];
}

export const DEFAULT_POLICY: FollowUpPolicy = { maxTouches: 3, waitDays: [3, 7] };

/** Every reason a contact is not getting another message, each provable from the log. */
export type SkipReason =
  | "replied"
  | "booked"
  | "never_sent"
  | "bounced_no_alternative"
  | "max_touches"
  | "not_yet_due"
  | "no_channel";

export interface FollowUpDue {
  personId: string;
  person: Person;
  segmentId: string;
  /** The touch about to be written: 2 for the first follow-up. */
  touch: number;
  channel: Channel;
  /** Set when the original channel bounced and we are moving to another one. */
  switchedFrom?: Channel;
  /** What went out last time, so the writer follows up rather than resending. */
  previousBody: string;
  lastAt: string;
  daysSince: number;
}

export interface FollowUpPlan {
  due: FollowUpDue[];
  skipped: { personId: string; reason: SkipReason }[];
}

const DAY_MS = 86_400_000;

/** Same channel unless it bounced: resending to a dead address is guaranteed waste. */
function channelFor(
  person: Person,
  last: OutreachEvent,
  bounced: boolean,
): { channel: Channel; switchedFrom?: Channel } | null {
  if (!bounced) return { channel: last.channel };
  if (person.company.webFormUrl) return { channel: "webform", switchedFrom: last.channel };
  if (person.company.roleEmail && last.channel !== "email") {
    return { channel: "email", switchedFrom: last.channel };
  }
  return null;
}

/** The skip list matters as much as the due list: which rule ended a sequence is a question. */
export function dueFollowUps(campaign: Campaign, policy: FollowUpPolicy, now: Date): FollowUpPlan {
  const due: FollowUpDue[] = [];
  const skipped: FollowUpPlan["skipped"] = [];

  const repliedIds = new Set(campaign.replies.map((r) => r.personId));
  const bookedIds = new Set(campaign.meetings.map((m) => m.personId));
  const draftOf = new Map(campaign.drafts.map((d) => [d.personId, d]));

  const eventsOf = new Map<string, OutreachEvent[]>();
  for (const e of campaign.events) {
    eventsOf.set(e.personId, [...(eventsOf.get(e.personId) ?? []), e]);
  }

  for (const person of campaign.people) {
    const skip = (reason: SkipReason) => skipped.push({ personId: person.id, reason });

    // A reply ends the sequence even if it was a no: a follow-up chases silence, not a decision.
    if (repliedIds.has(person.id)) { skip("replied"); continue; }
    if (bookedIds.has(person.id)) { skip("booked"); continue; }

    const events = eventsOf.get(person.id) ?? [];
    const sent = events.filter((e) => e.state === "sent");

    // Covers assisted drafts the human never sent, which would otherwise chase a phantom.
    if (sent.length === 0) { skip("never_sent"); continue; }
    if (sent.length >= policy.maxTouches) { skip("max_touches"); continue; }

    const last = sent[sent.length - 1]!;
    const daysSince = Math.floor((now.getTime() - new Date(last.at).getTime()) / DAY_MS);
    const wait = policy.waitDays[sent.length - 1] ?? policy.waitDays[policy.waitDays.length - 1] ?? 3;
    if (daysSince < wait) { skip("not_yet_due"); continue; }

    const bounced = events.some((e) => e.state === "bounced" && e.channel === last.channel);
    const route = channelFor(person, last, bounced);
    if (!route) { skip(bounced ? "bounced_no_alternative" : "no_channel"); continue; }

    due.push({
      personId: person.id,
      person,
      segmentId: person.segmentId,
      touch: sent.length + 1,
      channel: route.channel,
      ...(route.switchedFrom ? { switchedFrom: route.switchedFrom } : {}),
      previousBody: draftOf.get(person.id)?.body ?? "",
      lastAt: last.at,
      daysSince,
    });
  }

  return { due, skipped };
}

/** Counts for a run log, ordered so the largest reason reads first. */
export function skipSummary(plan: FollowUpPlan): { reason: SkipReason; count: number }[] {
  const by = new Map<SkipReason, number>();
  for (const s of plan.skipped) by.set(s.reason, (by.get(s.reason) ?? 0) + 1);
  return [...by.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

/** Contacts vs messages: one person touched three times is one contact, not three. */
export function touchStats(campaign: Campaign): {
  contacted: number;
  messages: number;
  perContact: number;
} {
  const byPerson = new Map<string, number>();
  for (const e of campaign.events) {
    if (e.state === "sent") byPerson.set(e.personId, (byPerson.get(e.personId) ?? 0) + 1);
  }
  const messages = [...byPerson.values()].reduce((a, n) => a + n, 0);
  return {
    contacted: byPerson.size,
    messages,
    perContact: byPerson.size ? Number((messages / byPerson.size).toFixed(2)) : 0,
  };
}
