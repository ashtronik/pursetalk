import { dailyIfTaken, free, type Plan } from "./plan.ts";
import type { Action, RequestStatus } from "./types.ts";

/** Minutes a person can choose to wait. 0 is off. */
export const WAITS: readonly number[] = [0, 10, 60, 180, 600, 1440];
export const isWait = (v: unknown): v is number => typeof v === "number" && WAITS.includes(v);

/** Money a want would take from things that already have a purpose. "beyond" is money that isn't there. */
export interface Touches {
  plans: number;
  savings: number;
  bills: number;
  beyond: number;
}

export type Decision = { kind: "fits"; leftAfter: number } | { kind: "wait"; dailyNow: number; dailyIfTaken: number; part: number | null; touches: Touches };

/** Answers "can I have this?" from the plan alone. `unit` is one whole dollar, naira or yen: a smaller part isn't worth offering. */
export function decide(p: Plan, amount: number, unit: number): Decision {
  if (amount <= p.left) return { kind: "fits", leftAfter: p.left - amount };
  const missing = Math.max(0, p.spentToday - p.safe), before = eat(p, missing), after = eat(p, missing + Math.max(0, amount - free(p)));
  return {
    kind: "wait", dailyNow: p.daily, dailyIfTaken: dailyIfTaken(p, amount), part: p.left >= unit ? p.left : null,
    touches: { plans: after.plans - before.plans, savings: after.savings - before.savings, bills: after.bills - before.bills, beyond: after.beyond - before.beyond },
  };
}

/** Takes money from trips first, then savings, then bills. */
function eat(p: Plan, amount: number): Touches {
  const plans = Math.min(amount, p.plans), savings = Math.min(amount - plans, p.savings), bills = Math.min(amount - plans - savings, p.bills);
  return { plans, savings, bills, beyond: amount - plans - savings - bills };
}

export type Refusal = "already decided" | "still waiting" | "not waiting" | "not open" | "doesn't fit";
export type Step = { ok: true; status: RequestStatus } | { ok: false; why: Refusal };

/** What a person can do with a request now. Urgent and never mind always work until it is decided. */
export function next(r: { status: RequestStatus; endsAt: number | null }, action: Action, now: { now: number; fits: boolean }): Step {
  if (r.status !== "open" && r.status !== "waiting") return { ok: false, why: "already decided" };
  if (action === "urgent") return { ok: true, status: "urgent" };
  if (action === "drop") return { ok: true, status: "dropped" };
  if (r.status === "waiting") {
    if (action === "part" || action === "wait") return { ok: false, why: "not open" };
    if (r.endsAt === null || now.now < r.endsAt) return { ok: false, why: "still waiting" };
    return { ok: true, status: action === "take" ? "taken" : "kept" };
  }
  if (action === "keep") return { ok: false, why: "not waiting" };
  if (action === "take") return now.fits ? { ok: true, status: "taken" } : { ok: false, why: "doesn't fit" };
  return { ok: true, status: action === "part" ? "part" : "waiting" };
}
