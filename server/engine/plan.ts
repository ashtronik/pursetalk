import { addDays, daysBetween, monthLater } from "../../shared/days.ts";
import type { Bill, Entry, Money } from "./types.ts";

/** Pay this many days before payday counts as that payday's money. */
const EARLY_PAY = 7;

export interface Plan {
  /** The next payday after today. */
  payday: string;
  days: number;
  /** Payday has come and no pay is written down yet. */
  askPayday: boolean;
  /** In the account now. */
  balance: number;
  /** The balance before today's ordinary spending. bills + savings + plans + safe always make exactly this. */
  start: number;
  bills: number;
  savings: number;
  plans: number;
  safe: number;
  daily: number;
  spentToday: number;
  left: number;
  over: number;
  short: number;
}

const sum = <T>(list: T[], pick: (x: T) => number) => list.reduce((n, x) => n + pick(x), 0);

/** Money in and money out of a list of entries. */
export const totals = (entries: Pick<Entry, "amount" | "bucket">[]) => ({
  out: sum(entries.filter((e) => e.bucket !== "income"), (e) => e.amount),
  in: sum(entries.filter((e) => e.bucket === "income"), (e) => e.amount),
});

/** A bill's unpaid dates up to the next payday, which is always after today. A date that has passed stays owed until a payment is written down for it, unless the bill was paused then. */
export function billState(bill: Bill, entries: Entry[], today: string, payday: string) {
  const paid = new Set(entries.filter((e) => e.billId === bill.id).map((e) => e.billDue));
  for (const d of bill.skips ?? []) paid.add(d);
  const since = bill.paused ? bill.pausedOn : undefined, owed: string[] = [], skips: string[] = [];
  let next = "";
  for (let n = 0; ; n++) {
    const due = monthLater(bill.firstDue, n), inPlan = due < payday;
    if (since && due >= since && due < today && !paid.has(due)) skips.push(due);
    else if (!paid.has(due)) {
      next ||= due;
      if (inPlan) owed.push(due);
    }
    if (next && !inPlan) break;
  }
  return { next, owed, skips, late: owed.filter((d) => d < today), reserve: bill.paused ? 0 : owed.length * bill.amount };
}

/** The payday `n` months before `payday`. Counted from the one the person gave, so the 31st comes back after a short month. */
export function paydayBefore(given: string, payday: string, n: number): string {
  let at = 0;
  while (monthLater(given, at) < payday) at++;
  return monthLater(given, at - n);
}

function findPayday(m: Money): { payday: string; askPayday: boolean } {
  let n = 0;
  while (monthLater(m.payday, n) <= m.today) n++;
  const paidFor = (day: string) => m.entries.some((e) => e.pay && e.day >= addDays(day, -EARLY_PAY) && e.day <= m.today);
  const payday = monthLater(m.payday, n);
  if (paidFor(payday)) return { payday: monthLater(m.payday, n + 1), askPayday: false };
  return { payday, askPayday: n > 0 && !paidFor(monthLater(m.payday, n - 1)) };
}

export function makePlan(m: Money): Plan {
  const { payday, askPayday } = findPayday(m), days = daysBetween(m.today, payday);
  const counted = totals(m.entries.filter((e) => e.id > m.balance.afterEntry && e.day >= m.balance.day));
  const balance = m.balance.amount + counted.in - counted.out;
  const spentToday = sum(m.entries.filter((e) => e.bucket === "daily" && e.day === m.today), (e) => e.amount);
  const start = balance + spentToday;
  const bills = sum(m.bills, (b) => billState(b, m.entries, m.today, payday).reserve);
  const savings = sum(m.goals, (g) => g.aside);
  const plans = sum(m.trips, (t) => (t.closed ? 0 : Math.max(0, t.amount - sum(m.entries.filter((e) => e.tripId === t.id), (e) => e.amount))));
  const safe = start - bills - savings - plans, daily = perDay(safe, days);
  return {
    payday, days, askPayday, balance, start, bills, savings, plans, safe, daily, spentToday,
    left: Math.max(0, daily - spentToday), over: Math.max(0, spentToday - daily), short: Math.max(0, -safe),
  };
}

/** Money in and money out since the last pay, so both cover the same dates. */
export interface Flow {
  from: string;
  in: Entry[];
  received: number;
  out: number;
  /** What was spent, largest category first. */
  categories: [name: string, amount: number][];
}

export function makeFlow(m: Money, p: Pick<Plan, "payday" | "askPayday">): Flow {
  const pays = m.entries.filter((e) => e.pay && e.day <= m.today).map((e) => e.day).sort();
  const from = pays.at(-1) ?? paydayBefore(m.payday, p.payday, p.askPayday ? 2 : 1), since = m.entries.filter((e) => e.day >= from), by = new Map<string, number>();
  for (const e of since) if (e.bucket !== "income") by.set(e.category, (by.get(e.category) ?? 0) + e.amount);
  const all = totals(since);
  return { from, in: since.filter((e) => e.bucket === "income"), received: all.in, out: all.out, categories: [...by].sort((a, b) => b[1] - a[1]) };
}

const perDay = (safe: number, days: number) => Math.max(0, Math.floor(safe / days));

/** The daily amount after taking this much out of the month. */
export const dailyIfTaken = (p: Plan, amount: number): number => perDay(p.safe - amount, p.days);

/** The daily amount from tomorrow on, with today's spending taken out. */
export const dailyTomorrow = (p: Plan): number => perDay(p.safe - p.spentToday, Math.max(1, p.days - 1));

/** Money that belongs to nothing yet: what can still be moved to savings without touching bills, savings or trips. */
export const free = (p: Plan): number => Math.max(0, p.safe - p.spentToday);
