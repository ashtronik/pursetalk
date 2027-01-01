import { addDays, shortDay, when } from "../../shared/days.ts";
import { format } from "../../shared/money.ts";
import type { Purse, RequestRow } from "../db/store.ts";
import { dailyTomorrow, type Plan } from "../engine/plan.ts";
import type { Decision } from "../engine/request.ts";
import type { Question, Unclear } from "./note.ts";

/** Every sentence PurseTalk says. They are built here from the person's own records, so an AI can't put a wrong amount or memory in one. */

const list = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

export function leftLine(p: Plan, currency: string): string {
  const m = (n: number) => format(n, currency);
  if (p.short) return p.askPayday ? `Your pay isn’t written down yet, so ${m(p.short)} is still needed.` : `You are ${m(p.short)} short before payday. Pause a bill or move savings back.`;
  return p.over ? `That is ${m(p.over)} over today’s amount, so the days until payday get smaller.` : `You have ${m(p.left)} left today.`;
}
export const dailyLine = (p: Plan, currency: string): string => (p.short ? leftLine(p, currency) : `Your daily amount is now ${format(p.daily, currency)}.`);

export function decisionLines(d: Decision, p: Plan, currency: string, asking = false): string[] {
  const m = (n: number) => format(n, currency);
  if (d.kind === "fits") return [`Yes. You’${asking ? "d" : "ll"} have ${m(d.leftAfter)} left for today.`];
  const t = d.touches, parts: [number, string][] = [[t.plans, "trip budgets"], [t.savings, "savings"], [t.bills, "bills"]];
  const from = list(parts.filter(([n]) => n > 0).map(([n, what]) => `${m(n)} from your ${what}`));
  const start = p.left ? `That is more than the ${m(p.left)} you have left today.` : p.spentToday ? "Today’s amount is already used." : "You have nothing to spend today.";
  if (from || t.beyond) return [start, `It would take ${[from, t.beyond && `${m(t.beyond)} you don’t have`].filter(Boolean).join(", and ")}.`];
  return [start, `Your bills and savings stay covered, but each day until payday would drop from ${m(d.dailyNow)} to ${m(d.dailyIfTaken)}.`];
}

const ENDS: Partial<Record<RequestRow["status"], string>> = { kept: "You waited, then didn’t need it.", part: "You took part of it.", dropped: "You let it go." };
/** How an earlier want ended. */
export const pastEnd = (r: RequestRow): string => r.status === "urgent" ? `You said it was urgent: “${r.reason}”.` : r.status === "taken" ? (r.waitMinutes ? "You waited, then took it." : "You took it.") : (ENDS[r.status] ?? "");
export const pastLine = (r: RequestRow, day: string, currency: string): string => `On ${shortDay(day)} you wanted ${format(r.amount, currency)} for ${r.name}. ${pastEnd(r)}`;

export function unclearLine(u: Unclear, currency: string, goals: string[]): string {
  switch (u.why) {
    case "no-amount": return `How much for ${u.name}?`;
    case "currency": return `You said ${u.text}, but your purse is in ${currencyName(currency)}. How much is ${u.name} in that?`;
    case "future": return `${u.name} hasn’t happened yet, so I didn’t write it down. Tell me once it’s paid.`;
    case "old": return `${u.name} was more than a year ago, so I left it out.`;
    case "no-bill": return `I don’t have a bill called ${u.name}. You can add it on the Bills page.`;
    case "no-goal": return goals.length ? `Which goal? You have ${list(goals)}.` : "You have no savings goal yet. Add one on the Savings page.";
    case "no-date": return `When is ${u.name} due next? Add it with its date on the Bills page.`;
    case "unused": return `I didn’t use ${u.text}. Tell me again if that was money.`;
  }
}

function billLine(purse: Purse, p: Plan, today: string): string {
  const bills = purse.bills().filter((b) => !b.paused), late = bills.find((b) => b.late.length), next = bills[0];
  if (late) return `${late.name} was due ${late.late[0] === addDays(today, -1) ? "yesterday" : `on ${shortDay(late.late[0]!)}`}. Tell me when you’ve paid it.`;
  if (!next) return "No bills are waiting.";
  return `${next.name} is due ${when(next.nextDue, today)}${p.short || next.nextDue >= p.payday ? "" : " and the money for it is ready"}.`;
}

function payLine(purse: Purse, today: string): string {
  const day = purse.payQuestion()!.day;
  return `Payday ${day === today ? "is today" : `was ${shortDay(day)}`}. Is your pay in?`;
}

function greeting(purse: Purse, now: number): string {
  const { zone, name } = purse.user(), hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(now));
  return `Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}${name ? `, ${name}` : ""}.`;
}

/** The daily summary. It needs no AI, so it always works. */
export function summary(purse: Purse, now: number): string[] {
  const { currency } = purse.user(), p = purse.plan(), today = purse.today(), wait = purse.waiting();
  return [
    greeting(purse, now), p.short || p.spentToday ? leftLine(p, currency) : `You have ${format(p.daily, currency)} for today.`,
    ...(p.askPayday ? [payLine(purse, today)] : []), billLine(purse, p, today), ...(wait ? [`You are waiting on ${wait.name}, ${format(wait.amount, currency)}.`] : []),
  ];
}

/** How the money until payday is shared out. The parts always add up to it, also when something was spent today. */
function untilPayday(p: Plan, m: (n: number) => string): string {
  if (!p.spentToday) return `That is ${m(p.daily)} a day for ${p.days} ${p.days === 1 ? "day" : "days"}.`;
  if (p.days === 1) return "That is for the rest of today.";
  return p.left ? `That is ${m(p.left)} more today, then ${m(p.daily)} a day.` : `Today’s amount is used, so that is ${m(dailyTomorrow(p))} a day from tomorrow.`;
}

export function answerLines(q: Question, purse: Purse, now: number): string[] {
  const { currency, zone } = purse.user(), p = purse.plan(), today = purse.today(), m = (n: number) => format(n, currency);
  switch (q) {
    case "left": return [leftLine(p, currency)];
    case "payday": return p.short ? [leftLine(p, currency)] : [`Until payday on ${shortDay(p.payday)} you can spend ${m(Math.max(0, p.safe - p.spentToday))}.`, untilPayday(p, m)];
    case "bills": {
      const due = purse.bills().filter((b) => !b.paused && b.nextDue < p.payday);
      return [billLine(purse, p, today), ...(due.length ? [`Before payday: ${list(due.map((b) => `${b.name} ${m(b.amount)}`))}.`] : [])];
    }
    case "spent": {
      const month = purse.history().filter((e) => !e.deleted && e.bucket !== "income" && e.day.startsWith(today.slice(0, 7))), total = month.reduce((n, e) => n + e.amount, 0), by = new Map<string, number>();
      for (const e of month) by.set(e.category, (by.get(e.category) ?? 0) + e.amount);
      const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 3);
      return total ? [`You have spent ${m(total)} this month.`, `Most of it: ${list(top.map(([c, n]) => `${c} ${m(n)}`))}.`] : ["You have spent nothing yet this month."];
    }
    case "savings": {
      const goals = purse.goals();
      return goals.length ? goals.slice(0, 4).map((g) => `${g.name} has ${m(g.saved)} of ${m(g.target)}.`) : ["You have no savings goal yet."];
    }
    case "wait": {
      const w = purse.waiting();
      if (!w) return ["No wait is running."];
      const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(w.endsAt!);
      return [w.ready ? `The wait for ${w.name} is over. Do you still want it?` : `You are waiting on ${w.name}, ${m(w.amount)}. The wait ends at ${time}.`];
    }
    case "kept": {
      const { total } = purse.kept();
      return [total ? `You have kept ${m(total)} this month by waiting.` : "You haven’t kept anything by waiting yet this month."];
    }
    case "summary": return summary(purse, now);
    case "other": return ["I can write down what you spend, earn and owe, and check a want against your plan.", "Try saying: “Lunch was 12”, or “I want 80 for headphones”."];
  }
}

const currencyName = (currency: string) => (new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "name" }).formatToParts(2).find((x) => x.type === "currency")?.value ?? currency).replace(/^US /, "");

/** Writes amounts the way they are spoken, because a voice stumbles over signs such as ₦ and over ".00". */
export function aloud(line: string, currency: string): string {
  const sign = format(0, currency).replace(/[\d.,\s]+/g, ""), at = sign.replace(/[$.*+?^{}()|[\]\\]/g, "\\$&");
  const names = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "name", maximumFractionDigits: 0 });
  const text = line.replace(new RegExp(`${at}\\s?(\\d[\\d,]*)(\\.\\d+)?`, "g"), (_, whole: string, part: string | undefined) => {
    const cents = part && Number(part) ? part : "", one = whole === "1" && !cents;
    const name = one ? (names.formatToParts(1).find((x) => x.type === "currency")?.value ?? currency) : currencyName(currency);
    return `${whole}${cents} ${name.replace(/^US /, "")}`;
  });
  return text.replace(/[“”]/g, "");
}

/** What is said after a decision about a want. */
export function answeredLines(r: RequestRow, taken: number, purse: Purse): string[] {
  const { currency } = purse.user(), m = (n: number) => format(n, currency), daily = dailyLine(purse.plan(), currency);
  switch (r.status) {
    case "waiting": return [`Good. I’ll ask you again about ${r.name} when the clock runs out.`];
    case "kept": return [`You kept ${m(r.amount)}. That makes ${m(purse.kept().total)} this month.`, "You can move some of it to savings."];
    case "urgent": return [`Recorded ${m(taken)} for ${r.name}. Your reason: “${r.reason}”.`, daily];
    case "taken": return r.waitMinutes ? [`Recorded ${m(taken)} for ${r.name}.`, daily] : [`Recorded ${m(taken)} for ${r.name}.`, leftLine(purse.plan(), currency)];
    case "part": return [`Recorded ${m(taken)}, a part of ${r.name}.`, leftLine(purse.plan(), currency)];
    default: return [r.endsAt ? "Okay, I stopped the clock. Nothing was spent." : "Okay. Nothing changed."];
  }
}

/** Plain words for every "no" that has none of its own. */
export const REFUSALS: Record<string, string> = {
  "not-found": "That isn’t here any more.", "already decided": "You already decided this one.", "still waiting": "The wait isn’t over yet.", "not waiting": "There is no wait to end.", "not open": "The wait is already running.",
  "doesn't fit": "That is more than you have left today.", "one-wait": "One wait is already running. Finish that one first.", "too-little": "That is less than you already wrote down for this trip.", deleted: "That entry was deleted. Put it back first.",
  "key-reused": "Something went wrong with that tap. Please try again.",
};
