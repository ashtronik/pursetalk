import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../shared/days.ts";
import type { State } from "../web/src/api.ts";
import { balanceUndo, dayTotal, iconOf, parseBalance, planPaid, planWith, planWithPay, topCategories, typed } from "../web/src/words.ts";
import { demo, site, TODAY, type Browser } from "./browser.ts";

const now = async (b: Browser) => (await b.get("/api/me")).body as unknown as State;

test("what a pop-up says would change is what the server then does", async (t) => {
  const s = await site(t), b = await demo(s), did = async (what: string, more: object) => { const r = await b.do(what, more); assert.equal(r.status, 200, JSON.stringify(r.body)); };
  let was = await now(b);
  assert.deepEqual(planWith(was, {}), was.plan, "with no change it is the plan itself");
  for (const [amount, day] of [[90000, TODAY], [4123, TODAY], [7000, addDays(TODAY, -1)]] as const) {
    const bill = was.bills[0]!, said = planPaid(was, bill, amount, day);
    await did("bill.pay", { id: bill.id, amount, day });
    was = await now(b);
    assert.deepEqual(said, was.plan, `paying ${amount} for ${bill.name}`);
  }
  for (const amount of [0, 5000, 250000]) {
    const said = planWith(was, { balance: amount });
    await did("balance", { amount });
    was = await now(b);
    assert.deepEqual(said, was.plan, `a balance of ${amount}`);
  }
  await did("settings", { payday: addDays(TODAY, 1) });
  s.clock.now += 20 * 3600_000;
  was = await now(b);
  assert.ok(was.pay, "payday has come");
  const said = planWithPay(was, 260000, was.today);
  await did("pay", { amount: 260000, day: was.today });
  assert.deepEqual(said, (await now(b)).plan, "pay that came in");
});

test("a total always equals what is listed under it", async (t) => {
  const s = await site(t), b = await demo(s), { entries, flow, plan, bills, goals, trips, kept } = await now(b), add = (l: number[]) => l.reduce((n, x) => n + x, 0);
  assert.equal(add(topCategories(flow.categories).map(([, n]) => n)), flow.out);
  assert.equal(add(flow.in.map((e) => e.amount)), flow.received);
  assert.equal(add(entries.filter((e) => !e.deleted && e.bucket !== "income" && e.day >= flow.from).map((e) => e.amount)), flow.out);
  assert.equal(plan.bills + plan.savings + plan.plans + plan.safe, plan.start);
  assert.equal(add(bills.filter((x) => !x.paused && x.nextDue < plan.payday).map((x) => x.amount)), plan.bills);
  assert.equal(add(goals.map((g) => g.aside)), plan.savings);
  assert.equal(add(trips.filter((x) => !x.closed).map((x) => Math.max(0, x.amount - x.spent))), plan.plans);
  assert.equal(add(kept.list.map((r) => r.amount)), kept.total);
  assert.deepEqual(topCategories([["A", 5], ["B", 4], ["C", 3], ["D", 2]]), [["A", 5], ["B", 4], ["Everything else", 5]]);
  const one = entries.find((e) => e.bucket !== "income")!;
  assert.equal(dayTotal([{ ...one, amount: 100 }, { ...one, amount: 50, deleted: true }], "USD"), "$1.00 out", "a deleted line doesn't count");
});

test("typed amounts read back as they were", () => {
  for (const [minor, currency] of [[191200, "USD"], [5, "USD"], [1912, "JPY"], [123456789, "NGN"], [1234, "KWD"]] as const) assert.equal(parseBalance(typed(minor, currency), currency), minor, currency);
  assert.deepEqual([parseBalance("0", "USD"), parseBalance("0.00", "USD"), parseBalance("-5", "USD"), parseBalance("abc", "USD"), parseBalance("", "USD")], [0, 0, null, null, null]);
});

test("a picture follows the name, then the category", () => {
  assert.deepEqual([iconOf({ name: "Taxi home" }), iconOf({ name: "Thing", category: "Food" }), iconOf({ name: "Salary", bucket: "income" }), iconOf({ name: "Current", bucket: "bill" }), iconOf({ name: "Rent", bucket: "bill" }), iconOf({ name: "Training" }), iconOf({ name: "Saturday market" })], ["bus", "food", "inn", "bill", "home", "cart", "cart"]);
});

test("money out starts again at the last payday, also when an older month was busy", async (t) => {
  const s = await site(t), b = await demo(s), { flow } = await now(b);
  await b.do("add", { items: [{ name: "Old shoes", amount: 9900, day: addDays(flow.from, -1) }] });
  const after = await now(b);
  assert.ok(after.entries.some((e) => e.name === "Old shoes"), "it is written down");
  assert.deepEqual([after.flow.out, after.flow.from], [flow.out, flow.from]);
});

test("Undo puts a corrected balance back, and never offers an amount from another currency", () => {
  const dollars = { balance: 191200, currency: "USD" }, corrected = { balance: 50000, currency: "USD" }, yen = { balance: 1912, currency: "JPY" };
  assert.equal(balanceUndo(null, dollars, corrected), 191200);
  assert.equal(balanceUndo(191200, corrected, corrected), 191200, "nothing changed, so the way back stays");
  assert.equal(balanceUndo(191200, corrected, dollars), null, "it has just been used");
  assert.equal(balanceUndo(null, dollars, yen), null);
  assert.equal(balanceUndo(191200, corrected, { balance: 500, currency: "JPY" }), null);
});
