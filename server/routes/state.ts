import { decisionLines } from "../ai/say.ts";
import type { Meter } from "../ai/meter.ts";
import type { Purse } from "../db/store.ts";
import type { Session } from "../people.ts";

/** Messages a day that need an AI. */
export const TALKS = { demo: 12, member: 40 };
const ENTRIES = 400;

export const talkKey = (p: Purse) => [p.today(), `talk ${p.id}`] as const;

/** Everything the screens show, in one answer, so no two parts of a page can disagree. */
export function state(p: Purse, s: Session, meter: Meter) {
  const { currency, country, zone, payday, waitMinutes, voice, demo, name } = p.user(), plan = p.plan(), history = p.history(), pictures = p.withFiles(), asking = p.asking(), waiting = p.waiting();
  const limit = demo ? TALKS.demo : TALKS.member, last = p.messages().findLast((m) => m.data.want === asking?.id);
  /** A want with today's answer to it, in the same words PurseTalk speaks. */
  const answered = <T extends { amount: number }>(want: T) => {
    const decision = p.check(want.amount);
    return { ...want, decision, lines: decisionLines(decision, plan, currency) };
  };
  return {
    now: p.now(), today: p.today(), user: { name, email: s.account?.email ?? null, currency, country, zone, payday, waitMinutes, voice, demo }, plan, flow: p.flow(), pay: p.payQuestion(), balanceDay: p.money().balance.day,
    bills: p.bills(), goals: p.goals(), trips: p.trips(history), entries: history.slice(0, ENTRIES).map((e) => ({ ...e, receipt: pictures.has(e.id) })), more: history.length > ENTRIES,
    asking: asking && { ...answered(asking), past: last?.data.past ?? null }, waiting: waiting && answered(waiting),
    kept: p.kept(), messages: p.messages(), talk: { left: Math.max(0, limit - meter.used(...talkKey(p))), limit },
  };
}
export type State = ReturnType<typeof state>;
