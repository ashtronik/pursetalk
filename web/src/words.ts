import { addDays, daysBetween, shortDay } from "../../shared/days.ts";
import { decimals, format, parse } from "../../shared/money.ts";
import { makePlan, type Plan } from "../../server/engine/plan.ts";
import type { Entry, Money } from "../../server/engine/types.ts";
import { checkup } from "../../server/extras/checkup.ts";
import type { BillRow, EntryRow, State } from "./api.ts";
import type { IconName } from "./art.tsx";

/** Words and sums the screens share. The money rules themselves are the server's own, imported, never written twice. */

export const isLong = (text: string) => text.length > 9; // a long amount goes under the name
export const isLongName = (name: string) => name.length > 22;

/** An amount as a person would type it, for the inside of a box. */
export function typed(minor: number, currency: string): string {
  const d = decimals(currency), t = String(minor).padStart(d + 1, "0");
  return d ? `${t.slice(0, -d)}.${t.slice(-d)}` : t;
}
/** Like `parse`, but an account can also hold nothing. */
export const parseBalance = (text: string, currency: string): number | null => (/^\s*0+(?:\.0*)?\s*$/.test(text) ? 0 : parse(text, currency));

interface Held { balance: number; currency: string }
/** What Undo beside the balance puts back: the amount from before a correction. A new currency only changes the label, so the old number means nothing there. */
export const balanceUndo = (undo: number | null, was: Held, now: Held): number | null =>
  was.currency !== now.currency ? null : was.balance === now.balance ? undo : undo === now.balance ? null : was.balance;

export const dayLabel = (day: string, today: string): string => (day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : shortDay(day));
export const monthName = (day: string): string => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(Date.parse(day + "T00:00:00Z"));
export const dayCount = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;
export const waitWords = (minutes: number): string => (minutes < 60 ? `${minutes} minutes` : minutes === 60 ? "1 hour" : `${minutes / 60} hours`);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function greeting(now: number, zone: string, name: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(now));
  return `Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}${name ? `, ${name}` : ""}`;
}

/** "today", "yesterday" or the date, for something that was due. */
export const wasDue = (day: string, today: string): string => (day === addDays(today, -1) ? "yesterday" : `on ${shortDay(day)}`);
/** "today", "tomorrow" or the date, for something that comes. */
export const comesOn = (day: string, today: string): string => { const n = daysBetween(today, day); return n === 0 ? "today" : n === 1 ? "tomorrow" : shortDay(day); };
export const payTitle = (day: string, today: string): string => (day === today ? "Payday is today" : `Payday was ${shortDay(day)}`);

export const shortLine = (p: Plan, currency: string): string =>
  p.askPayday ? `Your pay isn’t written down yet, so ${format(p.short, currency)} is still needed.` : `You are ${format(p.short, currency)} short before payday.`;
export const dailyChange = (was: Plan, now: Plan, currency: string): string =>
  now.short ? shortLine(now, currency) : now.daily === was.daily ? `Your daily amount stays ${format(now.daily, currency)}.` : `Your daily amount goes from ${format(was.daily, currency)} to ${format(now.daily, currency)}.`;
/** The small line under "Left today". */
export const spentLine = (p: Plan, currency: string): string =>
  p.short ? (p.askPayday ? "Waiting for your pay." : shortLine(p, currency)) : p.over ? `You are ${format(p.over, currency)} over today. The plan spreads it out tomorrow.` : `${format(p.spentToday, currency)} of ${format(p.daily, currency)} spent`;

/** What the plan would be after a change, before anything is sent. */
export function planWith(s: State, change: { entry?: Partial<Entry> & Pick<Entry, "amount" | "bucket" | "day">; balance?: number; paused?: ReadonlySet<number> }): Plan {
  const last = Math.max(0, ...s.entries.map((e) => e.id)), money: Money = {
    today: s.today, payday: s.user.payday, balance: { amount: s.plan.balance, day: s.balanceDay, afterEntry: last }, entries: s.entries.filter((e) => !e.deleted),
    // A bill's earlier dates are all paid, so counting can start at the next one.
    bills: s.bills.map((b) => ({ ...b, firstDue: b.nextDue, paused: change.paused && b.kind === "sub" ? change.paused.has(b.id) : b.paused })), goals: s.goals, trips: s.trips,
  };
  if (change.balance !== undefined) money.balance = { amount: change.balance, day: s.today, afterEntry: last };
  if (change.entry) money.entries.push({ id: last + 1, name: "", category: "Other", cash: false, pay: false, billId: null, billDue: null, tripId: null, ...change.entry });
  return makePlan(money);
}
/** Before a subscription's next payment: a pause here doesn't stop the company. */
export const cancelBy = (b: { name: string; nextDue: string }, today: string): string =>
  b.nextDue > today ? `Cancel with ${b.name} before ${shortDay(b.nextDue)}, or it will still charge you.` : `Cancel with ${b.name} now: it ${b.nextDue === today ? "is due today" : `was due ${wasDue(b.nextDue, today)}`}.`;
/** What the choices in a check-up would do. `paused` holds every subscription on Pause. */
export function checkupLines(s: State, paused: ReadonlySet<number>): { result: string; cancel: string[]; button: string } {
  const { currency } = s.user, { rows } = checkup(s.bills), off = rows.filter((b) => paused.has(b.id) && !b.paused), on = rows.filter((b) => !paused.has(b.id) && b.paused), year = (l: typeof rows) => format(l.reduce((n, b) => n + b.year, 0), currency), name = (l: typeof rows) => (l.length === 1 ? l[0]!.name : `${l.length} subscriptions`);
  if (!off.length && !on.length) return { result: "", cancel: [], button: "Keep it this way" };
  const said = [off.length && `Pausing ${name(off)} frees ${year(off)} a year.`, on.length && `${name(on)} ${on.length === 1 ? "costs" : "cost"} ${year(on)} a year.`, dailyChange(s.plan, planWith(s, { paused }), currency)].filter(Boolean).join(" ");
  return { result: said, cancel: off.map((b) => cancelBy(b, s.today)), button: off.length && on.length ? "Save my choices" : off.length ? `Pause ${name(off)}` : `Put ${name(on)} back` };
}
export const planPaid = (s: State, b: BillRow, amount: number, day: string): Plan => planWith(s, { entry: { amount, day, bucket: "bill", billId: b.id, billDue: b.nextDue } });
export const planWithPay = (s: State, amount: number, day: string): Plan => planWith(s, { entry: { amount, day, bucket: "income", pay: true } });

const NAMED: [RegExp, IconName][] = [[/\b(lunch|dinner|breakfast|food|coffee|snack|restaurant)/i, "food"], [/\b(bus|taxi|fares?|trains?|fuel|uber|transport)\b/i, "bus"], [/\b(grocer|market|shop)/i, "cart"], [/\b(gift|present)/i, "gift"], [/\b(rent|home|house)\b/i, "home"]];
export function iconOf(e: { name: string; category?: string; bucket?: string }): IconName {
  if (e.bucket === "income") return "inn";
  return NAMED.find(([word]) => word.test(e.name))?.[1] ?? (e.bucket === "bill" ? "bill" : (NAMED.find(([word]) => word.test(e.category ?? ""))?.[1] ?? "cart"));
}

/** "$45.70 out, $2,600.00 in" for one day. */
export function dayTotal(list: EntryRow[], currency: string): string {
  const live = list.filter((e) => !e.deleted), out = live.filter((e) => e.bucket !== "income"), inn = live.filter((e) => e.bucket === "income"), sum = (l: EntryRow[]) => format(l.reduce((n, e) => n + e.amount, 0), currency);
  return [out.length || !inn.length ? `${sum(out)} out` : "", inn.length ? `${sum(inn)} in` : ""].filter(Boolean).join(", ");
}

/** The two largest categories, and the rest together when there are more than three. */
export const topCategories = (list: [string, number][]): [string, number][] => (list.length > 3 ? [...list.slice(0, 2), ["Everything else", list.slice(2).reduce((n, c) => n + c[1], 0)]] : list);

export const keptLine = (r: { decidedAt: number | null; waitMinutes: number | null }, zone: string): string =>
  `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(r.decidedAt ?? 0)}, ${lowerFirst(r.waitMinutes ? `Waited ${waitWords(r.waitMinutes)}` : "Thought about it")}, then you didn’t need it`;

/** The first day pay can have come in for the payday being asked about. */
export const earliestPay = (payday: string): string => addDays(payday, -7);

const currencyNames = new Intl.DisplayNames("en", { type: "currency" }), countryNames = new Intl.DisplayNames("en", { type: "region" });
/** Browsers still list money that is no longer in use. */
const ENDED = new Set(["ANG", "BGN", "CUC", "HRK", "SLL", "ZWL"]);
const USUAL = ["USD", "EUR", "GBP", "NGN", "JPY", "KES", "GHS", "ZAR", "INR", "CAD"];
export const CURRENCIES: [string, string][] = [...USUAL, ...Intl.supportedValuesOf("currency").filter((c) => !USUAL.includes(c) && !/^X[A-EPSTUX]/.test(c) && !ENDED.has(c))].map((c) => [c, `${c}, ${currencyNames.of(c)}`]);
/** Two-letter codes of today's countries and territories, by name. */
const CODES = "AF AX AL DZ AS AD AO AI AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BA BW BR VG BN BG BF BI KH CM CA CV BQ KY CF TD CL CN CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI XK KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU MK MP NO OM PK PW PS PA PG PY PE PH PL PT PR QA RE RO RU RW WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA KR SS ES LK BL KN LC MF PM VC SD SR SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UY UZ VU VA VE VN VI WF YE ZM ZW".split(" ");
export const COUNTRIES: [string, string][] = CODES.map((c): [string, string] => [c, countryNames.of(c) ?? c]).sort((a, b) => a[1].localeCompare(b[1], "en"));
/** Kept when somebody doesn't say. It counts as a country where only the backup AI may be used. */
export const NOT_SAID = "Not said";
