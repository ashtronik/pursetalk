import assert from "node:assert/strict";
import { test } from "node:test";
import { billState, dailyIfTaken, makePlan, totals } from "../server/engine/plan.ts";
import { bill, entry, goal, sample, trip } from "./purse.ts";

const TODAY = "2026-12-29";

test("the approved preview's purse gives 30.00 a day", () => {
  const p = makePlan(sample());
  assert.deepEqual([p.start, p.bills, p.savings, p.plans, p.safe, p.days, p.daily, p.left], [191200, 108000, 15000, 17200, 51000, 17, 3000, 3000]);
});

test("spending today lowers what is left, not the daily amount", () => {
  const p = makePlan(sample({ entries: [entry({ amount: 1150 })] }));
  assert.deepEqual([p.daily, p.spentToday, p.left, p.over, p.balance, p.start], [3000, 1150, 1850, 0, 190050, 191200]);
});

test("spending too much today shows how much over, and tomorrow's amount gets smaller", () => {
  const m = sample({ entries: [entry({ amount: 5000 })] }), today = makePlan(m), tomorrow = makePlan({ ...m, today: "2026-12-30" });
  assert.deepEqual([today.left, today.over], [0, 2000]);
  assert.equal(tomorrow.daily, Math.floor((51000 - 5000) / 16));
  assert.equal(tomorrow.spentToday, 0);
});

test("money in raises the plan", () => {
  const p = makePlan(sample({ entries: [entry({ bucket: "income", amount: 17000 })] }));
  assert.equal(p.daily, 4000);
  assert.equal(p.spentToday, 0);
});

test("an extra comes off the whole month, not off today", () => {
  const p = makePlan(sample({ entries: [entry({ bucket: "extra", amount: 8000 })] }));
  assert.deepEqual([p.daily, p.left, p.spentToday, p.balance], [Math.floor(43000 / 17), Math.floor(43000 / 17), 0, 183200]);
  assert.equal(dailyIfTaken(makePlan(sample()), 8000), p.daily, "the forecast shown before is what really happens");
});

test("paying a bill from its own money changes nothing else", () => {
  const m = sample(), rent = m.bills[0]!, before = makePlan(m);
  const after = makePlan({ ...m, entries: [entry({ bucket: "bill", amount: 90000, billId: rent.id, billDue: "2027-01-01" })] });
  assert.equal(after.daily, before.daily);
  assert.equal(after.bills, before.bills - 90000);
  assert.equal(after.balance, before.balance - 90000);
});

test("a bill stays set aside after its date until it is recorded as paid", () => {
  const m = sample({ today: "2027-01-04" });
  assert.equal(makePlan(m).bills, 108000);
  const rent = m.bills[0]!;
  assert.deepEqual(billState(rent, m.entries, m.today, m.payday).late, ["2027-01-01"]);
});

test("a bill due today is still kept, even when payday is today", () => {
  const p = makePlan(sample({ today: "2027-01-15", payday: "2027-01-15", bills: [bill({ firstDue: "2027-01-15", amount: 90000 })] }));
  assert.equal(p.bills, 90000);
});

test("a bill after payday is not taken from this pay, and a paused one is not counted", () => {
  const p = makePlan(sample({ bills: [bill({ firstDue: "2027-01-15" }), bill({ firstDue: "2027-01-20" }), bill({ firstDue: "2027-01-14", amount: 700 }), bill({ paused: true })] }));
  assert.equal(p.bills, 700);
});

test("a monthly bill that comes twice before payday is kept twice", () => {
  const b = bill({ firstDue: "2026-12-31", amount: 5000 });
  const p = makePlan(sample({ payday: "2027-02-10", bills: [b] }));
  assert.equal(p.bills, 10000, "Dec 31 and Jan 31");
  assert.equal(billState(b, [entry({ bucket: "bill", billId: b.id, billDue: "2026-12-31" })], TODAY, "2027-02-10").next, "2027-01-31");
});

test("another bill's payment does not cover this one", () => {
  const b = bill({ firstDue: "2027-01-01" });
  assert.equal(billState(b, [entry({ bucket: "bill", billId: b.id + 1, billDue: "2027-01-01" })], TODAY, "2027-01-15").next, "2027-01-01");
});

test("trip spending uses the trip's own money first", () => {
  const market = trip({ amount: 12000 }), buy = (amount: number) => sample({ trips: [market], entries: [entry({ bucket: "trip", tripId: market.id, amount })] });
  const none = makePlan(sample({ trips: [market] }));
  assert.equal(makePlan(buy(5000)).plans, 7000);
  assert.equal(makePlan(buy(5000)).safe, none.safe, "inside the budget nothing else moves");
  assert.equal(makePlan(buy(15000)).plans, 0);
  assert.equal(makePlan(buy(15000)).safe, none.safe - 3000, "only the part over the budget counts");
  assert.equal(makePlan(buy(15000)).spentToday, 0);
});

test("closing a trip gives back what was not spent", () => {
  const market = trip({ amount: 12000, closed: true }), p = makePlan(sample({ trips: [market], entries: [entry({ bucket: "trip", tripId: market.id, amount: 5000 })] }));
  assert.equal(p.plans, 0);
  assert.equal(p.safe, 191200 - 5000 - 108000 - 15000);
});

test("a plan that is short never shows a negative daily amount, and says how short", () => {
  const p = makePlan(sample({ balance: { amount: 50000, day: TODAY, afterEntry: 0 } }));
  assert.deepEqual([p.daily, p.left, p.short], [0, 0, 108000 + 15000 + 17200 - 50000]);
});

test("money from before the balance was given is history, not a second subtraction", () => {
  const old = entry({ id: 5, day: "2026-12-28", amount: 1400 }), late = entry({ id: 60, day: "2026-12-28", amount: 1400 });
  const p = makePlan(sample({ balance: { amount: 191200, day: TODAY, afterEntry: 10 }, entries: [old, late] }));
  assert.equal(p.balance, 191200, "written down later, but it happened before");
});

test("correcting the balance in the middle of a day keeps today's spending in view", () => {
  const lunch = entry({ id: 5, amount: 1150 });
  const p = makePlan(sample({ balance: { amount: 180000, day: TODAY, afterEntry: 5 }, entries: [lunch] }));
  assert.equal(p.balance, 180000);
  assert.equal(p.start, 181150);
  assert.equal(p.spentToday, 1150);
});

test("after payday the plan moves to the next one and asks, instead of offering a month of money in a day", () => {
  const p = makePlan(sample({ today: "2027-01-15" }));
  assert.deepEqual([p.payday, p.days, p.askPayday], ["2027-02-15", 31, true]);
  const paid = makePlan(sample({ today: "2027-01-16", entries: [entry({ bucket: "income", pay: true, day: "2027-01-15", amount: 260000 })] }));
  assert.deepEqual([paid.payday, paid.askPayday], ["2027-02-15", false]);
});

test("pay that comes early is spread to the next payday, not spent in one day", () => {
  const p = makePlan(sample({ today: "2027-01-14", entries: [entry({ bucket: "income", pay: true, day: "2027-01-14", amount: 260000 })] }));
  assert.deepEqual([p.payday, p.days], ["2027-02-15", 32]);
  const gift = makePlan(sample({ today: "2027-01-14", entries: [entry({ bucket: "income", day: "2027-01-14", amount: 5000 })] }));
  assert.equal(gift.payday, "2027-01-15", "other money in does not move payday");
});

test("last month's pay does not count as this month's", () => {
  assert.equal(makePlan(sample({ entries: [entry({ bucket: "income", pay: true, day: "2026-12-15", amount: 260000 })] })).payday, "2027-01-15");
});

test("a payday on the 31st stays at the end of each month", () => {
  assert.equal(makePlan(sample({ today: "2027-02-01", payday: "2026-12-31" })).payday, "2027-02-28");
  assert.equal(makePlan(sample({ today: "2027-03-01", payday: "2026-12-31" })).payday, "2027-03-31");
});

test("goals only set aside the money that is in this account", () => {
  assert.equal(makePlan(sample({ goals: [goal({ elsewhere: 64000, aside: 100 }), goal({ aside: 250 })] })).savings, 350);
});

test("a list's total is the sum of the rows in it", () => {
  assert.deepEqual(totals([entry({ amount: 1150 }), entry({ amount: 8000, bucket: "extra" }), entry({ amount: 5000, bucket: "income" })]), { out: 9150, in: 5000 });
  assert.deepEqual(totals([]), { out: 0, in: 0 });
});
