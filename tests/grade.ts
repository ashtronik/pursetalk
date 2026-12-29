import type { Known, Reading } from "../server/ai/note.ts";
import { parse } from "../shared/money.ts";
import { BILLS, GOALS, TRIPS, type Note } from "./notes.ts";

export const TODAY = "2026-12-29";
const named = (names: string[]) => names.map((name, n) => ({ id: n + 1, name }));
export const known = (n: Partial<Note> = {}): Known => ({ today: TODAY, currency: n.currency ?? "USD", bills: named(BILLS), trips: named(TRIPS), goals: named(GOALS), past: [] });

/**
 * "right": everything is as it should be. "wrong": something would be written down that nobody said, the only result that
 * does harm. "asked": nothing false, but the person has to answer a question or say it again.
 */
export function grade(n: Note, r: Reading): { mark: "right" | "wrong" | "asked"; why: string } {
  // When the person has to be asked, nothing at all may be written down yet.
  const left = (n.asks ? [] : n.items).map(([kind, amount, more = {}]) => ({ kind, amount: amount === null ? null : parse(String(amount), n.currency ?? "USD"), day: more.day ?? TODAY, ref: more.match === undefined ? null : [...BILLS, ...TRIPS, ...GOALS].find((x) => x === more.match) }));
  const names = [...BILLS, ...TRIPS, ...GOALS], k = known(n);
  for (const i of r.items) {
    const own = [...k.bills, ...k.trips, ...k.goals].filter((x) => x.id === i.ref).map((x) => x.name);
    const at = left.findIndex((w) => w.kind === i.kind && w.amount === i.amount && w.day === i.day && (w.ref == null || !names.includes(w.ref) || own.includes(w.ref)));
    if (at < 0) return { mark: "wrong", why: `${i.kind} ${i.amount} ${i.day} ${i.name}` };
    left.splice(at, 1);
  }
  const missing = left.map((w) => `${w.kind} ${w.amount}`);
  if (n.asks && !r.unclear.length) missing.push("had to ask");
  if (n.question && r.question !== n.question) missing.push(`question ${n.question}, got ${r.question}`);
  return missing.length ? { mark: "asked", why: missing.join(", ") } : { mark: "right", why: "" };
}
