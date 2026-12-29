import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { openDb, type Db } from "../server/db/open.ts";
import { createUser, Purse, type NewUser } from "../server/db/store.ts";

/** Dec 29, 2026, 10:00 in Lagos. Tests move this clock themselves and never use today's date. */
export const NOON = Date.UTC(2026, 11, 29, 9, 0);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export class Clock {
  now = NOON;
  readonly read = () => this.now;
}

export function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "pursetalk-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

let keys = 0;
export const key = () => `key-${++keys}`;

export const person = (more: Partial<NewUser> = {}): NewUser => ({ currency: "USD", country: "NG", zone: "Africa/Lagos", payday: "2027-01-15", balance: 191200, waitMinutes: 180, demo: false, ...more });

export function newPurse(more: Partial<NewUser> = {}, db: Db = openDb(":memory:"), clock = new Clock()) {
  const id = createUser(db, person(more), clock.read);
  return { db, clock, id, purse: new Purse(db, id, clock.read) };
}

/** The purse of the approved preview: 30.00 a day. */
export function samplePurse(more: Partial<NewUser> = {}, db?: Db, clock?: Clock) {
  const it = newPurse(more, db, clock), p = it.purse;
  const bills: Record<string, number> = {};
  for (const [name, amount, nextDue, kind] of [["Rent", 90000, "2027-01-01", "bill"], ["TV streaming", 1799, "2027-01-03", "sub"], ["Phone", 4500, "2027-01-05", "bill"], ["Electricity", 6800, "2027-01-08", "bill"], ["Claude Pro", 2000, "2027-01-10", "sub"], ["Gym", 2901, "2027-01-12", "sub"]] as const)
    bills[name] = p.addBill(key(), { name, amount, nextDue, kind });
  const goal = p.addGoal(key(), { name: "Emergency money", target: 100000 });
  p.moveSavings(key(), goal, 15000);
  const market = p.addTrip(key(), { name: "Saturday market", items: "Rice, oil", amount: 12000 });
  p.addTrip(key(), { name: "Bus fares", items: "", amount: 5200 });
  return { ...it, bills, goal, market };
}
