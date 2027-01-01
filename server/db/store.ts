import { createHash, hkdfSync, randomBytes } from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import { addDays, daysBetween, isDay, isZone, localDay } from "../../shared/days.ts";
import { decimals, format, isCurrency, LARGEST_MAJOR, relabel } from "../../shared/money.ts";
import { billState, free, makeFlow, makePlan, paydayBefore, type Flow, type Plan } from "../engine/plan.ts";
import type { Unclear } from "../ai/note.ts";
import { decide, isWait, next, type Decision } from "../engine/request.ts";
import { lock, unlock } from "../connectors/lock.ts";
import { isMonth, makeReport, type Report, type Saved } from "../extras/report.ts";
import type { Action, Bill, Bucket, Entry, Goal, Money, RequestStatus, Trip } from "../engine/types.ts";
import { together, type Db } from "./open.ts";

/** A plain "no" with a reason the screen can explain. Anything else that is thrown is a fault. */
export class Refused extends Error {
  readonly code: string;
  constructor(code: string, message = code) {
    super(message);
    this.code = code;
  }
}

export interface NewUser {
  currency: string;
  country: string;
  zone: string;
  payday: string;
  balance: number;
  waitMinutes: number;
  demo: boolean;
  name?: string;
}

export interface NewEntry {
  name: string;
  amount: number;
  day?: string;
  income?: boolean;
  /** Regular pay, which moves the plan to the next payday. */
  pay?: boolean;
  category?: string;
  cash?: boolean;
  billId?: number;
  tripId?: number;
}

export interface EntryRow extends Entry {
  rule: string;
  reason: string;
  deleted: boolean;
  edited: boolean;
}

export interface RequestRow {
  id: number;
  name: string;
  amount: number;
  said: string;
  reason: string;
  status: RequestStatus;
  waitMinutes: number | null;
  endsAt: number | null;
  createdAt: number;
  decidedAt: number | null;
}

/** What a reply holds besides its words, so the screen can show it again later. */
export interface MessageData {
  lines: string[];
  /** Which AI read the note, or "code" when none was needed. */
  by?: string;
  entries?: number[];
  /** The want to decide on. */
  want?: number;
  past?: { said: string; day: string; end: string };
  /** A bill whose name was only close: written down after a yes. */
  confirm?: { billId: number; amount: number; day: string; name: string; cash: boolean };
  /** Our own question that is still waiting for an amount. */
  open?: Unclear;
}

export interface Message {
  id: number;
  who: "me" | "app";
  text: string;
  at: number;
  data: MessageData;
}

type Row = Record<string, string | number | null | Uint8Array>;
type NewBill = { name: string; amount: number; nextDue: string; kind: "bill" | "sub" };

const MONEY_IN = "Money in";
const DEMO_WAIT = 20_000;
const bad = (what: string) => new Refused("bad-input", what);

function words(value: unknown, most: number, what: string): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!text || [...text].length > most) throw bad(`${what} needs 1 to ${most} letters.`);
  return text;
}
const maybe = (value: unknown, most: number, what: string) => (value === undefined || value === "" ? "" : words(value, most, what));

function money(value: unknown, currency: string, least = 1): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < least || value > LARGEST_MAJOR * 10 ** decimals(currency)) throw bad("That amount can't be used.");
  return value;
}

function futurePayday(value: unknown, today: string): string {
  if (!isDay(value) || value <= today || daysBetween(today, value) > 366) throw bad("Choose a payday after today, within a year.");
  return value;
}

export function waitName(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}

export function createUser(db: Db, u: NewUser, clock: () => number = Date.now): number {
  if (!isCurrency(u.currency) || !isZone(u.zone) || !isWait(u.waitMinutes)) throw bad("Currency, time zone or wait length is not known.");
  const now = clock(), today = localDay(now, u.zone), payday = futurePayday(u.payday, today), balance = money(u.balance, u.currency, 0), country = words(u.country, 40, "Country");
  return together(db, () => {
    const id = Number(db.prepare("INSERT INTO users (created_at, currency, country, zone, payday, wait_minutes, demo, file_key, name, space) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(now, u.currency, country, u.zone, payday, u.waitMinutes, u.demo ? 1 : 0, randomBytes(32), maybe(u.name, 40, "Your name"), randomBytes(16).toString("hex")).lastInsertRowid);
    db.prepare("INSERT INTO balances (user_id, created_at, amount, currency, day, after_entry) VALUES (?, ?, ?, ?, ?, 0)").run(id, now, balance, u.currency, today);
    return id;
  });
}

/**
 * One person's money. Every read and write carries their id, so another person's rows are simply "not found".
 * Every write takes a key from the tap that caused it: the same key again returns the first answer and changes nothing.
 */
export class Purse {
  readonly db: Db;
  readonly id: number;
  private readonly clock: () => number;

  constructor(db: Db, userId: number, clock: () => number = Date.now) {
    this.db = db;
    this.id = userId;
    this.clock = clock;
  }

  // Reading

  user() {
    const u = this.row("SELECT * FROM users WHERE id = :me");
    if (!u) throw new Refused("not-found");
    return { currency: u["currency"] as string, country: u["country"] as string, zone: u["zone"] as string, payday: u["payday"] as string, waitMinutes: u["wait_minutes"] as number, voice: u["voice"] === 1, demo: u["demo"] === 1, name: u["name"] as string, space: u["space"] as string, payLater: u["pay_later"] as string };
  }

  today(): string {
    return localDay(this.clock(), this.user().zone);
  }

  now = (): number => this.clock();

  /** Names only, for the AI. It never sees a balance. */
  names() {
    const pick = (table: string, more = "") => this.rows(`SELECT id, name FROM ${table} WHERE user_id = :me AND deleted_at IS NULL${more} ORDER BY id`) as unknown as { id: number; name: string }[];
    return { today: this.today(), currency: this.user().currency, bills: pick("bills"), trips: pick("trips", " AND closed = 0"), goals: pick("goals") };
  }

  /** Everything the money rules need, in the currency the user has now. */
  money(): Money {
    const user = this.user(), balance = this.row("SELECT * FROM balances WHERE user_id = :me ORDER BY id DESC LIMIT 1")!, history = this.history();
    return {
      today: localDay(this.clock(), user.zone), payday: user.payday,
      balance: { amount: inCurrency(balance, "amount", user.currency), day: balance["day"] as string, afterEntry: balance["after_entry"] as number },
      entries: history.filter((e) => !e.deleted), bills: this.rows("SELECT * FROM bills WHERE user_id = :me AND deleted_at IS NULL").map((b) => toBill(b, user.currency)), goals: this.goals(), trips: this.trips(history),
    };
  }

  plan(): Plan {
    return makePlan(this.money());
  }

  flow(): Flow {
    const m = this.money();
    return makeFlow(m, makePlan(m));
  }

  /** The payday whose pay isn't written down yet. `later` is true for the rest of the day after "Not yet". */
  payQuestion(): { day: string; later: boolean } | null {
    const { payday, askPayday } = this.plan();
    return askPayday ? { day: paydayBefore(this.user().payday, payday, 1), later: this.user().payLater === this.today() } : null;
  }

  /** "Not yet": the question comes back tomorrow. */
  askPayTomorrow(key: string): void {
    this.once(key, ["askPayTomorrow"], () => this.run("UPDATE users SET pay_later = ? WHERE id = :me", this.today()));
  }

  /** The newest version of every entry, newest first. Deleted ones stay in the list and say so. */
  history(): EntryRow[] {
    const { currency } = this.user();
    const rows = this.rows("SELECT * FROM versions WHERE id IN (SELECT max(id) FROM versions WHERE user_id = :me GROUP BY entry_id) ORDER BY day DESC, entry_id DESC");
    const edited = new Set(this.rows("SELECT DISTINCT entry_id FROM versions WHERE user_id = :me AND change = 'edit'").map((r) => r["entry_id"]));
    return rows.map((r) => ({
      id: r["entry_id"] as number, name: r["name"] as string, amount: inCurrency(r, "amount", currency), day: r["day"] as string, bucket: r["bucket"] as Bucket, category: r["category"] as string,
      cash: r["cash"] === 1, pay: r["pay"] === 1, billId: r["bill_id"] as number | null, billDue: r["bill_due"] as string | null, tripId: r["trip_id"] as number | null,
      rule: r["rule"] as string, reason: r["reason"] as string, deleted: r["change"] === "delete", edited: edited.has(r["entry_id"]),
    }));
  }

  bills(): (Bill & { nextDue: string; late: string[] })[] {
    const m = this.money(), { payday } = makePlan(m);
    return m.bills.map((b) => ({ ...b, nextDue: billState(b, m.entries, m.today, payday).next, late: billState(b, m.entries, m.today, payday).late })).sort((a, b) => (a.nextDue < b.nextDue ? -1 : a.nextDue > b.nextDue ? 1 : a.id - b.id));
  }

  goals(): (Goal & { saved: number })[] {
    const aside = new Map<number, number>(), { currency } = this.user();
    for (const m of this.rows("SELECT * FROM moves WHERE user_id = :me")) aside.set(m["goal_id"] as number, (aside.get(m["goal_id"] as number) ?? 0) + inCurrency(m, "amount", currency));
    return this.rows("SELECT * FROM goals WHERE user_id = :me AND deleted_at IS NULL ORDER BY id").map((g) => {
      const id = g["id"] as number, elsewhere = inCurrency(g, "elsewhere", currency), here = aside.get(id) ?? 0;
      return { id, name: g["name"] as string, target: inCurrency(g, "target", currency), elsewhere, aside: here, saved: elsewhere + here };
    });
  }

  trips(history = this.history()): (Trip & { spent: number })[] {
    const live = history.filter((e) => !e.deleted && e.tripId !== null), { currency } = this.user();
    return this.rows("SELECT * FROM trips WHERE user_id = :me AND deleted_at IS NULL ORDER BY id").map((t) => ({
      id: t["id"] as number, name: t["name"] as string, items: t["items"] as string, amount: inCurrency(t, "amount", currency), closed: t["closed"] === 1,
      spent: live.filter((e) => e.tripId === t["id"]).reduce((n, e) => n + e.amount, 0),
    }));
  }

  /** The wait that is running or ready to decide. */
  waiting(): (RequestRow & { ready: boolean }) | null {
    const found = this.row("SELECT * FROM requests WHERE user_id = :me AND status = 'waiting'"), r = found && toRequest(found, this.user().currency);
    return r ? { ...r, ready: this.clock() >= r.endsAt! } : null;
  }

  /** The want on the table: asked, not decided, not waiting. */
  asking(): RequestRow | null {
    const r = this.row("SELECT * FROM requests WHERE user_id = :me AND status = 'open' ORDER BY id DESC LIMIT 1");
    return r ? toRequest(r, this.user().currency) : null;
  }

  request(id: number): RequestRow {
    const r = this.found(this.row("SELECT * FROM requests WHERE user_id = :me AND id = ?", id));
    return toRequest(r, this.user().currency);
  }

  /** What the person decided before, newest first. */
  pastRequests(): RequestRow[] {
    const { currency } = this.user();
    return this.rows("SELECT * FROM requests WHERE user_id = :me AND decided_at IS NOT NULL ORDER BY decided_at DESC, id DESC").map((r) => toRequest(r, currency));
  }

  /** Money kept by waiting in the current month. */
  kept(): { total: number; list: RequestRow[] } {
    const list = this.keptIn(this.today().slice(0, 7));
    return { total: list.reduce((n, r) => n + r.amount, 0), list };
  }
  private keptIn(month: string): RequestRow[] {
    const { zone } = this.user();
    return this.pastRequests().filter((r) => r.status === "kept" && localDay(r.decidedAt!, zone).startsWith(month));
  }

  /** The person's whole record, for "Download my data". */
  everything() {
    const tables = ["balances", "entries", "versions", "bills", "goals", "moves", "trips", "requests", "messages"];
    return { settings: { ...this.user(), space: undefined }, ...Object.fromEntries(tables.map((t) => [t, this.rows(`SELECT * FROM ${t} WHERE user_id = :me ORDER BY id`).map((r) => ({ ...r, user_id: undefined }))])) };
  }

  // Entries

  /** Writes down everything from one note, or nothing if any part of it can't be used. */
  add(key: string, items: NewEntry[]): number[] {
    return this.once(key, ["add", items], () => {
      if (!Array.isArray(items) || !items.length || items.length > 50) throw bad("Nothing to write down.");
      const m = this.money();
      return items.map((item) => this.addOne(item, m));
    });
  }

  edit(key: string, id: number, to: { name: string; amount: number; category: string; cash: boolean }): void {
    this.once(key, ["edit", id, to], () => {
      const old = this.entry(id), income = to.category === MONEY_IN, was = old.bucket === "income";
      if (old.deleted) throw new Refused("deleted");
      const moved: Partial<EntryRow> = income ? { bucket: "income", billId: null, billDue: null, tripId: null } : was ? { bucket: "daily", pay: false } : {};
      this.version(id, "edit", { ...old, ...moved, name: words(to.name, 40, "The name"), amount: money(to.amount, this.user().currency), category: words(to.category, 40, "The category"), cash: Boolean(to.cash), rule: "Corrected by you" });
    });
  }

  remove(key: string, id: number): void {
    this.once(key, ["remove", id], () => {
      const old = this.entry(id);
      if (!old.deleted) this.version(id, "delete", old);
    });
  }

  restore(key: string, id: number): void {
    this.once(key, ["restore", id], () => {
      const old = this.entry(id);
      if (!old.deleted) return;
      // If that month's bill was paid again in the meantime, this payment covers the next month.
      const taken = old.billId !== null && this.money().entries.some((e) => e.billId === old.billId && e.billDue === old.billDue);
      this.version(id, "restore", taken ? { ...old, billDue: this.nextDue(old.billId!) } : old);
    });
  }

  /** The balance as it is now. Earlier entries stay in the history but no longer change it. */
  setBalance(key: string, amount: number): void {
    this.once(key, ["setBalance", amount], () => {
      const { currency } = this.user();
      this.run("INSERT INTO balances (user_id, created_at, amount, currency, day, after_entry) VALUES (:me, ?, ?, ?, ?, (SELECT coalesce(max(id), 0) FROM entries))", this.clock(), money(amount, currency, 0), currency, this.today());
    });
  }

  /** The newest entry with this name from the last month. */
  lastNamed(name: string): EntryRow | undefined {
    const same = (e: EntryRow) => e.name.toLowerCase() === name.toLowerCase(), first = addDays(this.today(), -31);
    return this.history().find((e) => !e.deleted && e.day >= first && same(e));
  }

  // Talking

  /** Oldest first. */
  messages(most = 60): Message[] {
    return this.rows("SELECT * FROM messages WHERE user_id = :me ORDER BY id DESC LIMIT ?", most).reverse().map(toMessage);
  }

  message(id: number): Message | undefined {
    const m = this.row("SELECT * FROM messages WHERE user_id = :me AND id = ?", id);
    return m && toMessage(m);
  }

  /** What was answered to this tap before. */
  reply(key: string): Message | undefined {
    const m = this.row("SELECT * FROM messages WHERE user_id = :me AND key = ? AND who = 'app'", key);
    return m && toMessage(m);
  }

  /** Keeps what the person said, if anything, and the answer to it. */
  keep(key: string, said: string, data: MessageData): Message {
    const put = (who: "me" | "app", text: string, more: string) => this.run("INSERT INTO messages (user_id, created_at, key, who, text, data) VALUES (:me, ?, ?, ?, ?, ?)", this.clock(), key, who, text, more);
    return together(this.db, () => {
      if (said) put("me", said, "{}");
      return this.message(put("app", data.lines.join(" "), JSON.stringify(data)))!;
    });
  }

  // Wants

  /** Answers "can I afford this?" and changes nothing. */
  check(amount: number): Decision {
    const { currency } = this.user();
    return decide(this.plan(), money(amount, currency), 10 ** decimals(currency));
  }

  ask(key: string, want: { name: string; amount: number; said: string }): { id: number; decision: Decision } {
    return this.once(key, ["ask", want], () => {
      const { currency } = this.user(), amount = money(want.amount, currency), now = this.clock();
      this.run("UPDATE requests SET status = 'dropped', decided_at = ? WHERE user_id = :me AND status = 'open'", now);
      const id = this.run("INSERT INTO requests (user_id, created_at, name, amount, currency, said, status) VALUES (:me, ?, ?, ?, ?, ?, 'open')", now, words(want.name, 40, "The name"), amount, currency, maybe(want.said, 1000, "The note"));
      return { id, decision: decide(this.plan(), amount, 10 ** decimals(currency)) };
    });
  }

  answer(key: string, id: number, action: Action, with_: { reason?: string; part?: number } = {}): { status: RequestStatus; endsAt: number | null; entryId: number | null } {
    return this.once(key, ["answer", id, action, with_], () => {
      const found = this.row("SELECT * FROM requests WHERE user_id = :me AND id = ?", id);
      if (!found) throw new Refused("not-found");
      const user = this.user(), r = toRequest(found, user.currency), now = this.clock(), plan = this.plan(), step = next(r, action, { now, fits: r.amount <= plan.left });
      if (!step.ok) throw new Refused(step.why);
      if (step.status === "waiting") {
        if (this.waiting()) throw new Refused("one-wait");
        const endsAt = now + (user.demo && user.waitMinutes ? DEMO_WAIT : user.waitMinutes * 60_000);
        this.run("UPDATE requests SET status = 'waiting', ends_at = ?, wait_minutes = ? WHERE user_id = :me AND id = ?", endsAt, user.waitMinutes, id);
        return { status: step.status, endsAt, entryId: null };
      }
      const reason = step.status === "urgent" ? words(with_.reason, 140, "The reason") : "";
      const write = (e: Partial<EntryRow>) => this.write({ name: r.name, amount: r.amount, bucket: "extra", reason, ...e }).id;
      let entryId: number | null = null;
      if (step.status === "urgent") entryId = write({ rule: "Urgent, no wait" });
      if (step.status === "taken") entryId = r.status === "open" ? write({ bucket: "daily", rule: "Fitted today’s amount" }) : write({ rule: r.waitMinutes ? `Waited ${waitName(r.waitMinutes)}, then taken` : "Taken from the whole month" });
      if (step.status === "part") {
        const part = money(with_.part, user.currency);
        if (part > plan.left || part >= r.amount) throw new Refused("doesn't fit");
        entryId = write({ name: `${[...r.name].slice(0, 34).join("")}, part`, amount: part, bucket: "daily", rule: "Took part of it, bills and savings untouched" });
      }
      this.run("UPDATE requests SET status = ?, reason = ?, decided_at = ?, entry_id = ? WHERE user_id = :me AND id = ?", step.status, reason, now, entryId, id);
      return { status: step.status, endsAt: r.endsAt, entryId };
    });
  }

  // Bills

  addBill(key: string, b: NewBill): number {
    return this.once(key, ["addBill", b], () => {
      const { currency } = this.user(), { name, amount, nextDue, kind } = this.checkBill(b);
      return this.run("INSERT INTO bills (user_id, created_at, name, amount, currency, first_due, kind) VALUES (:me, ?, ?, ?, ?, ?, ?)", this.clock(), name, amount, currency, nextDue, kind);
    });
  }

  editBill(key: string, id: number, to: NewBill): void {
    this.once(key, ["editBill", id, to], () => {
      const old = this.bill(id), keepsDate = to.nextDue === this.nextDue(id), { currency } = this.user();
      const { name, amount, nextDue, kind } = this.checkBill(to, keepsDate);
      const was = amount > old.amount ? old.amount : amount === old.amount ? old.was : null;
      this.run("UPDATE bills SET name = ?, amount = ?, currency = ?, first_due = ?, kind = ?, was = ? WHERE user_id = :me AND id = ?", name, amount, currency, keepsDate ? old.firstDue : nextDue, kind, was, id);
    });
  }

  /** Writes down that a bill was paid. It covers the oldest date still owed. */
  payBill(key: string, id: number, how: { amount?: number; day?: string } = {}): number {
    return this.once(key, ["payBill", id, how], () => {
      const b = this.bill(id);
      return this.addOne({ name: b.name, amount: how.amount ?? b.amount, billId: id, category: "Bills", ...(how.day ? { day: how.day } : {}) });
    });
  }

  pauseBill(key: string, id: number, paused: boolean): void {
    this.once(key, ["pauseBill", id, paused], () => this.pause(id, paused));
  }

  worry(key: string, id: number): void {
    this.once(key, ["worry", id], () => this.touch("bills", id, "worried = 1"));
  }

  answerWorry(key: string, id: number, answer: "keep" | "pause" | "aside"): void {
    this.once(key, ["answerWorry", id, answer], () => {
      this.touch("bills", id, "worried = 0");
      if (answer === "pause") this.pause(id, true);
    });
  }

  /** The answers of one subscription check-up, all together or not at all. */
  checkUp(key: string, pause: number[], keep: number[]): void {
    this.once(key, ["checkUp", pause, keep], () => {
      if (new Set([...pause, ...keep]).size !== pause.length + keep.length) throw bad("Choose Keep or Pause once for each.");
      for (const [ids, paused] of [[pause, true], [keep, false]] as const) for (const id of ids) {
        if (this.bill(id).kind !== "sub") throw new Refused("not-found");
        this.touch("bills", id, "worried = 0");
        this.pause(id, paused);
      }
    });
  }

  /** What came due during the pause is skipped for good; what was late before it is still owed. */
  private pause(id: number, paused: boolean): void {
    const m = this.money(), b = this.found(m.bills.find((x) => x.id === id));
    if (b.paused === paused) return;
    if (paused) this.touch("bills", id, "paused = 1, paused_on = ?", m.today);
    else this.touch("bills", id, "paused = 0, paused_on = '', skips = ?", JSON.stringify([...(b.skips ?? []), ...billState(b, m.entries, m.today, m.payday).skips]));
  }

  /** True when a payment for this bill was written down after `at`, and still stands. */
  paidSince(id: number, at: number): boolean {
    const ids = new Set(this.history().filter((e) => e.billId === id && !e.deleted).map((e) => e.id));
    return this.rows("SELECT id FROM entries WHERE user_id = :me AND created_at >= ?", at).some((r) => ids.has(r["id"] as number));
  }

  removeBill = (key: string, id: number): void => this.hide(key, "bills", id);
  restoreBill = (key: string, id: number): void => this.show(key, "bills", id);

  // Savings

  addGoal(key: string, g: { name: string; target: number; elsewhere?: number }): number {
    return this.once(key, ["addGoal", g], () => {
      const { currency } = this.user();
      return this.run("INSERT INTO goals (user_id, created_at, name, target, elsewhere, currency) VALUES (:me, ?, ?, ?, ?, ?)", this.clock(), words(g.name, 40, "The name"), money(g.target, currency), money(g.elsewhere ?? 0, currency, 0), currency);
    });
  }

  editGoal(key: string, id: number, to: { name: string; target: number }): void {
    this.once(key, ["editGoal", id, to], () => {
      const { currency } = this.user(), elsewhere = this.goal(id).elsewhere;
      this.touch("goals", id, "name = ?, target = ?, elsewhere = ?, currency = ?", words(to.name, 40, "The name"), money(to.target, currency), elsewhere, currency);
    });
  }

  /** Puts money into a goal, or takes it out with a minus. Never more than is free, or than the goal holds here. */
  moveSavings(key: string, id: number, amount: number): void {
    this.once(key, ["moveSavings", id, amount], () => {
      const g = this.goal(id), { currency } = this.user();
      money(Math.abs(amount), currency);
      const most = amount > 0 ? free(this.plan()) : g.aside;
      if (Math.abs(amount) > most) throw new Refused("too-much", amount > 0 ? `You can put in up to ${format(most, currency)} without touching bills.` : `You can take out up to ${format(most, currency)} here.`);
      this.run("INSERT INTO moves (user_id, created_at, goal_id, amount, currency) VALUES (:me, ?, ?, ?, ?)", this.clock(), id, amount, currency);
    });
  }

  removeGoal = (key: string, id: number): void => this.hide(key, "goals", id);
  restoreGoal = (key: string, id: number): void => this.show(key, "goals", id);

  // Trips

  addTrip(key: string, t: { name: string; items: string; amount: number }): number {
    return this.once(key, ["addTrip", t], () => {
      const { currency } = this.user();
      return this.run("INSERT INTO trips (user_id, created_at, name, items, amount, currency) VALUES (:me, ?, ?, ?, ?, ?)", this.clock(), words(t.name, 40, "The name"), maybe(t.items, 80, "The list"), money(t.amount, currency), currency);
    });
  }

  editTrip(key: string, id: number, to: { name: string; items: string; amount: number }): void {
    this.once(key, ["editTrip", id, to], () => {
      const { currency } = this.user();
      this.touch("trips", id, "name = ?, items = ?, amount = ?, currency = ?", words(to.name, 40, "The name"), maybe(to.items, 80, "The list"), money(to.amount, currency), currency);
    });
  }

  /** Closes a trip with what it really cost. Whatever wasn't written down during the trip becomes one entry. */
  finishTrip(key: string, id: number, cost: number): void {
    this.once(key, ["finishTrip", id, cost], () => {
      const t = this.trip(id), rest = money(cost, this.user().currency, 0) - t.spent;
      if (rest < 0) throw new Refused("too-little");
      if (rest > 0) this.addOne({ name: t.name, amount: rest, tripId: id });
      this.touch("trips", id, "closed = 1");
    });
  }

  removeTrip = (key: string, id: number): void => this.hide(key, "trips", id);
  restoreTrip = (key: string, id: number): void => this.show(key, "trips", id);

  // Files

  private fileKey = () => this.row("SELECT file_key FROM users WHERE id = :me")!["file_key"] as Uint8Array;

  /** Writes a receipt down and keeps its picture, locked with the person's own key. It stays here until Box has it. */
  addReceipt(key: string, e: NewEntry, picture: { type: string; bytes: Uint8Array }): { entryId: number; fileId: number } {
    return this.once(key, ["addReceipt", e, picture.type], () => {
      const m = this.money(), entryId = this.addOne(e, m), name = `${randomBytes(16).toString("hex")}.locked`;
      const fileId = this.run("INSERT INTO files (user_id, created_at, name, type, entry_id, locked) VALUES (:me, ?, ?, ?, ?, ?)", this.clock(), name, picture.type, entryId, lock(this.fileKey(), name, picture.bytes));
      return { entryId, fileId };
    });
  }

  /** A locked file that Box doesn't have yet. */
  waitingFile(id: number): { name: string; locked: Uint8Array } | undefined {
    return this.row("SELECT name, locked FROM files WHERE user_id = :me AND id = ? AND locked IS NOT NULL", id) as { name: string; locked: Uint8Array } | undefined;
  }

  fileMoved(id: number, boxId: string): void {
    this.run("UPDATE files SET box_id = ?, locked = NULL WHERE user_id = :me AND id = ?", boxId, id);
  }

  withFiles = (): Set<number> => new Set(this.rows("SELECT entry_id FROM files WHERE user_id = :me").map((r) => r["entry_id"] as number));

  /** The opened picture of an entry. `fetch` gets it from Box. */
  async file(entryId: number, fetch: (boxId: string) => Promise<Uint8Array>): Promise<{ type: string; bytes: Buffer }> {
    const f = this.found(this.row("SELECT * FROM files WHERE user_id = :me AND entry_id = ?", entryId)), key = this.fileKey();
    const locked = (f["locked"] as Uint8Array | null) ?? (await fetch(f["box_id"] as string));
    return { type: f["type"] as string, bytes: unlock(key, f["name"] as string, locked) };
  }

  // Monthly reports

  /** Every month with something written down, newest first. */
  months(): string[] {
    return [...new Set(this.history().filter((e) => !e.deleted).map((e) => e.day.slice(0, 7)))].sort().reverse();
  }

  /** One month in numbers, and whether the saved file still says the same. */
  report(month: unknown): { report: Report; saved: boolean } {
    if (!isMonth(month) || !this.months().includes(month)) throw new Refused("not-found", "Nothing is written down for that month.");
    const report = makeReport(month, this.history().filter((e) => !e.deleted), this.keptIn(month).map(({ name, amount }) => ({ name, amount }))), row = this.row("SELECT print FROM reports WHERE user_id = :me AND month = ?", month);
    return { report, saved: row !== undefined && this.printOf(report).equals(row["print"] as Uint8Array) };
  }

  /** Locks a month's report with a key of its own. It replaces the one before, whose key is gone with it. `name` is null when nothing changed. */
  saveReport(key: string, month: unknown): { name: string | null } {
    return this.once(key, ["saveReport", month], () => {
      const { report, saved } = this.report(month), { name: whose, currency } = this.user(), file: Saved = { report, who: { name: whose, currency, today: this.today() } };
      if (saved) return { name: null };
      const name = `${randomBytes(16).toString("hex")}.locked`, salt = randomBytes(32);
      this.run("DELETE FROM reports WHERE user_id = :me AND month = ?", report.month);
      this.run("INSERT INTO reports (user_id, created_at, month, name, salt, print, locked) VALUES (:me, ?, ?, ?, ?, ?, ?)", this.clock(), report.month, name, salt, this.printOf(report), lock(this.reportKey(salt), name, Buffer.from(JSON.stringify(file))));
      return { name };
    });
  }

  /** A locked report that Box doesn't have yet. One that was replaced in the meantime is no longer here. */
  waitingReport(name: string): { locked: Uint8Array } | undefined {
    return this.row("SELECT locked FROM reports WHERE user_id = :me AND name = ? AND locked IS NOT NULL", name) as { locked: Uint8Array } | undefined;
  }

  reportMoved(name: string, boxId: string): void {
    this.run("UPDATE reports SET box_id = ?, locked = NULL WHERE user_id = :me AND name = ?", boxId, name);
  }

  /** The opened report. `fetch` gets it from Box. */
  async reportFile(month: string, fetch: (boxId: string) => Promise<Uint8Array>): Promise<Saved> {
    const r = this.found(this.row("SELECT * FROM reports WHERE user_id = :me AND month = ?", month)), key = this.reportKey(r["salt"] as Uint8Array);
    return JSON.parse(unlock(key, r["name"] as string, (r["locked"] as Uint8Array | null) ?? (await fetch(r["box_id"] as string))).toString()) as Saved;
  }

  /** Needs the person's key and the report's own, so deleting either shuts the file. */
  private reportKey = (salt: Uint8Array) => new Uint8Array(hkdfSync("sha256", this.fileKey(), salt, "pursetalk report", 32));
  private printOf = (r: Report) => { const { name, currency } = this.user(); return createHash("sha256").update(JSON.stringify([r, name, currency])).digest(); };

  // Settings

  settings(key: string, to: { payday?: string; waitMinutes?: number; currency?: string; country?: string; zone?: string; voice?: boolean }): void {
    this.once(key, ["settings", to], () => {
      const u = { ...this.user(), ...to };
      if (!isCurrency(u.currency) || !isZone(u.zone) || !isWait(u.waitMinutes)) throw bad("That setting can't be used.");
      if (to.payday !== undefined) futurePayday(to.payday, this.today());
      this.run("UPDATE users SET payday = ?, wait_minutes = ?, currency = ?, country = ?, zone = ?, voice = ? WHERE id = :me", u.payday, u.waitMinutes, u.currency, words(u.country, 40, "Country"), u.zone, u.voice ? 1 : 0);
    });
  }

  // Inside

  /** Runs an action once for its key, together with everything it changes. A refused action leaves the key unused. */
  private once<T>(key: string, what: unknown[], work: () => T): T {
    if (typeof key !== "string" || !key || key.length > 100) throw bad("This action has no key.");
    const print = createHash("sha256").update(JSON.stringify(what)).digest();
    return together(this.db, () => {
      this.user();
      const before = this.row("SELECT what, result FROM done WHERE user_id = :me AND key = ?", key);
      if (before) {
        if (!print.equals(before["what"] as Uint8Array)) throw new Refused("key-reused");
        return (JSON.parse(before["result"] as string) as { value: T }).value;
      }
      const value = work();
      this.run("INSERT INTO done (user_id, key, what, result, created_at) VALUES (:me, ?, ?, ?, ?)", key, print, JSON.stringify({ value }), this.clock());
      return value;
    });
  }

  /** Writes one entry and adds it to `m`, so the next one in the same note sees it without reading everything again. */
  private addOne(e: NewEntry, m = this.money()): number {
    const { currency } = this.user(), amount = money(e.amount, currency), day = e.day ?? m.today;
    if (!isDay(day) || day > m.today) throw bad("Choose today or an earlier day.");
    if ([e.income, e.billId !== undefined, e.tripId !== undefined].filter(Boolean).length > 1) throw bad("An entry can only be one thing.");
    const base = { name: words(e.name, 40, "The name"), amount, day, cash: Boolean(e.cash) };
    const write = (x: Parameters<Purse["write"]>[0]) => {
      const row = this.write(x);
      m.entries.push(row);
      return row.id;
    };
    if (e.income) return write({ ...base, bucket: "income", category: MONEY_IN, pay: Boolean(e.pay), rule: "Bills and savings kept first" });
    if (e.billId !== undefined) return write({ ...base, bucket: "bill", category: "Bills", billId: e.billId, billDue: this.nextDue(e.billId, m), rule: "From the money set aside for it" });
    const category = maybe(e.category, 40, "The category") || "Other";
    if (e.tripId !== undefined) return write({ ...base, bucket: "trip", category, tripId: e.tripId, rule: `From the ${this.found(m.trips.find((t) => t.id === e.tripId)).name} plan` });
    const rule = day < m.balance.day ? "Before you gave your balance" : day < m.today ? "Spent on an earlier day" : amount <= makePlan(m).left ? "Inside today’s amount" : "Over today’s amount";
    return write({ ...base, bucket: "daily", category, rule });
  }

  private write(e: Partial<EntryRow> & Pick<EntryRow, "name" | "amount" | "bucket">): EntryRow {
    const id = this.run("INSERT INTO entries (user_id, created_at) VALUES (:me, ?)", this.clock());
    const row: EntryRow = { id, day: this.today(), category: "Other", cash: false, pay: false, billId: null, billDue: null, tripId: null, rule: "", reason: "", deleted: false, edited: false, ...e };
    this.version(id, "add", row);
    return row;
  }

  private version(id: number, change: "add" | "edit" | "delete" | "restore", e: EntryRow): void {
    this.run("INSERT INTO versions (user_id, entry_id, created_at, change, name, amount, currency, day, bucket, category, cash, pay, bill_id, bill_due, trip_id, rule, reason) VALUES (:me, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, this.clock(), change, e.name, e.amount, this.user().currency, e.day, e.bucket, e.category, e.cash ? 1 : 0, e.pay ? 1 : 0, e.billId, e.billDue, e.tripId, e.rule, e.reason);
  }

  private entry(id: number): EntryRow {
    return this.found(this.history().find((e) => e.id === id));
  }
  private bill(id: number): Bill {
    return this.found(this.money().bills.find((b) => b.id === id));
  }
  private goal(id: number): Goal {
    return this.found(this.goals().find((g) => g.id === id));
  }
  private trip(id: number): Trip & { spent: number } {
    return this.found(this.trips().find((t) => t.id === id));
  }
  private found<T>(x: T | undefined): T {
    if (x === undefined) throw new Refused("not-found");
    return x;
  }

  private nextDue(id: number, m = this.money()): string {
    return billState(this.found(m.bills.find((b) => b.id === id)), m.entries, m.today, m.payday).next;
  }

  private checkBill(b: NewBill, anyDate = false): NewBill {
    if (!isDay(b.nextDue) || (!anyDate && (b.nextDue < this.today() || b.nextDue > addDays(this.today(), 366)))) throw bad("Choose a date from today on, within a year.");
    if (b.kind !== "bill" && b.kind !== "sub") throw bad("Choose bill or subscription.");
    return { name: words(b.name, 40, "The name"), amount: money(b.amount, this.user().currency), nextDue: b.nextDue, kind: b.kind };
  }

  /** Changes one of the person's own rows that isn't deleted. */
  private touch(table: "bills" | "goals" | "trips", id: number, set: string, ...values: SQLInputValue[]): void {
    this.found(this.row(`SELECT id FROM ${table} WHERE user_id = :me AND id = ? AND deleted_at IS NULL`, id) ?? undefined);
    this.run(`UPDATE ${table} SET ${set} WHERE user_id = :me AND id = ?`, ...values, id);
  }

  private hide(key: string, table: "bills" | "goals" | "trips", id: number): void {
    this.once(key, ["hide", table, id], () => this.touch(table, id, "deleted_at = ?", this.clock()));
  }

  private show(key: string, table: "bills" | "goals" | "trips", id: number): void {
    this.once(key, ["show", table, id], () => {
      this.found(this.row(`SELECT id FROM ${table} WHERE user_id = :me AND id = ?`, id) ?? undefined);
      this.run(`UPDATE ${table} SET deleted_at = NULL WHERE user_id = :me AND id = ?`, id);
    });
  }

  // :me is always the person's id. It has a name so that it can't be mixed up with the other values, which follow in order.
  private row = (sql: string, ...values: SQLInputValue[]) => this.db.prepare(sql).get({ me: this.id }, ...values) as Row | undefined;
  private rows = (sql: string, ...values: SQLInputValue[]) => this.db.prepare(sql).all({ me: this.id }, ...values) as Row[];
  private run = (sql: string, ...values: SQLInputValue[]) => Number(this.db.prepare(sql).run({ me: this.id }, ...values).lastInsertRowid);
}

const toMessage = (m: Row): Message => ({ id: m["id"] as number, who: m["who"] as "me" | "app", text: m["text"] as string, at: m["created_at"] as number, data: { lines: [], ...(JSON.parse(m["data"] as string) as Partial<MessageData>) } });

/** An amount from the database, in the currency the user has now. */
const inCurrency = (r: Row, column: string, currency: string): number => relabel(r[column] as number, r["currency"] as string, currency);

const toBill = (b: Row, currency: string): Bill => ({
  id: b["id"] as number, name: b["name"] as string, amount: inCurrency(b, "amount", currency), firstDue: b["first_due"] as string, kind: b["kind"] as Bill["kind"],
  paused: b["paused"] === 1, pausedOn: b["paused_on"] as string, skips: JSON.parse(b["skips"] as string) as string[], worried: b["worried"] === 1, was: b["was"] === null ? null : inCurrency(b, "was", currency),
});

const toRequest = (r: Row, currency: string): RequestRow => ({
  id: r["id"] as number, name: r["name"] as string, amount: inCurrency(r, "amount", currency), said: r["said"] as string, reason: r["reason"] as string, status: r["status"] as RequestStatus,
  waitMinutes: r["wait_minutes"] as number | null, endsAt: r["ends_at"] as number | null, createdAt: r["created_at"] as number, decidedAt: r["decided_at"] as number | null,
});
