import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, monthLater } from "../shared/days.ts";
import { billState, makePlan } from "../server/engine/plan.ts";
import { decide } from "../server/engine/request.ts";
import type { Entry, Money } from "../server/engine/types.ts";
import { bill, entry, goal, trip } from "./purse.ts";
import { randomFrom } from "./random.ts";

type R = ReturnType<typeof randomFrom>;
const START = "2026-12-29";
const isLast = (day: string) => addDays(day, 1).slice(8) === "01";

/** A second, slower way to work out the bills: walk every single day and ask whether the bill falls on it. */
function billsByWalking(m: Money, payday: string): number {
  let sum = 0;
  for (const b of m.bills.filter((x) => !x.paused)) {
    for (let d = b.firstDue; d < payday || d <= m.today; d = addDays(d, 1)) {
      const falls = d.slice(8) === b.firstDue.slice(8) || (isLast(d) && d.slice(8) < b.firstDue.slice(8));
      if (falls && !m.entries.some((e) => e.billId === b.id && e.billDue === d)) sum += b.amount;
    }
  }
  return sum;
}

function purse(r: R): Money {
  const today = addDays(START, r.whole(0, 60));
  const bills = Array.from({ length: r.whole(0, 6) }, () => bill({ amount: r.whole(1, 90000), firstDue: addDays(today, r.whole(-40, 50)), paused: r.chance(0.2) }));
  const trips = Array.from({ length: r.whole(0, 3) }, () => trip({ amount: r.whole(1, 20000), closed: r.chance(0.2) }));
  const goals = Array.from({ length: r.whole(0, 3) }, () => goal({ aside: r.whole(0, 30000), elsewhere: r.whole(0, 50000) }));
  const entries = Array.from({ length: r.whole(0, 25) }, (): Entry => {
    const e = { amount: r.whole(1, 20000), day: addDays(today, -r.whole(0, 20)) }, b = bills.length ? r.pick(bills) : null, t = trips.length ? r.pick(trips) : null, kind = r.whole(1, 10);
    if (kind === 1) return entry({ ...e, bucket: "income", pay: r.chance(0.4) });
    if (kind === 2) return entry({ ...e, bucket: "extra" });
    if (kind === 3 && b) return entry({ ...e, bucket: "bill", billId: b.id, billDue: monthLater(b.firstDue, r.whole(0, 2)) });
    if (kind === 4 && t) return entry({ ...e, bucket: "trip", tripId: t.id });
    return entry(e);
  });
  const ids = entries.map((e) => e.id);
  return { today, payday: addDays(today, r.whole(-40, 45)), balance: { amount: r.whole(0, 300000), day: addDays(today, -r.whole(0, 20)), afterEntry: ids.length ? r.pick(ids) : 0 }, entries, bills, trips, goals };
}

test("5,000 random purses: every part adds up, and a second calculation agrees", () => {
  const r = randomFrom(7);
  let short = 0, withBills = 0;
  for (let n = 0; n < 5000; n++) {
    const m = purse(r), p = makePlan(m), note = `purse ${n}: ${JSON.stringify(m)}`;
    assert.equal(p.bills + p.savings + p.plans + p.safe, p.start, note);
    assert.equal(p.balance, p.start - p.spentToday, note);
    const counted = m.entries.filter((e) => e.id > m.balance.afterEntry && e.day >= m.balance.day);
    assert.equal(p.balance, counted.reduce((s, e) => s + (e.bucket === "income" ? e.amount : -e.amount), m.balance.amount), note);
    assert.equal(p.bills, billsByWalking(m, p.payday), note);
    assert.ok(p.payday > m.today && p.days >= 1, note);
    assert.ok(p.daily >= 0 && p.daily * p.days <= Math.max(0, p.safe) && Math.max(0, p.safe) - p.daily * p.days < p.days, note);
    assert.ok(p.left === Math.max(0, p.daily - p.spentToday) && p.over === Math.max(0, p.spentToday - p.daily) && p.short === Math.max(0, -p.safe), note);
    for (const v of Object.values(p)) if (typeof v === "number") assert.ok(Number.isSafeInteger(v), note);
    if (p.short) short++;
    if (p.bills) withBills++;
  }
  assert.ok(short > 300 && withBills > 3000, `the random purses must cover both kinds: ${short} short, ${withBills} with bills`);
});

test("5,000 random wants: the answer matches what happens when it is really taken", () => {
  const r = randomFrom(8), seen = { fits: 0, wait: 0, part: 0, touches: 0 };
  for (let n = 0; n < 5000; n++) {
    const m = purse(r), p = makePlan(m), amount = r.whole(1, r.pick([500, 5000, 200000])), d = decide(p, amount, 100), note = `want ${n} of ${amount}: ${JSON.stringify(m)}`;
    const after = (bucket: "daily" | "extra", a: number) => makePlan({ ...m, entries: [...m.entries, entry({ id: 1e9 + n, day: m.today, bucket, amount: a })] });
    const whole = (x: ReturnType<typeof makePlan>) => x.balance - x.bills - x.savings - x.plans;
    if (d.kind === "fits") {
      seen.fits++;
      assert.equal(after("daily", amount).left, d.leftAfter, note);
      assert.ok(whole(after("daily", amount)) >= 0, note);
    } else {
      seen.wait++;
      assert.equal(after("extra", amount).daily, d.dailyIfTaken, note);
      if (d.part) {
        seen.part++;
        const a = after("daily", d.part);
        assert.ok(a.left === 0 && a.over === 0 && whole(a) >= 0 && d.part < amount, note);
      }
      const eaten = d.touches.plans + d.touches.savings + d.touches.bills + d.touches.beyond;
      assert.equal(eaten, Math.max(0, -whole(after("extra", amount))) - Math.max(0, -whole(p)), note);
      if (eaten) seen.touches++;
    }
  }
  for (const [k, v] of Object.entries(seen)) assert.ok(v > 200, `too few "${k}" cases to prove anything: ${v}`);
});

test("600 people who follow the daily amount for a whole month never run short", () => {
  const r = randomFrom(9);
  let days = 0, paid = 0;
  for (let n = 0; n < 600; n++) {
    const m: Money = { today: START, payday: addDays(START, r.whole(3, 40)), balance: { amount: 400000, day: START, afterEntry: 0 }, entries: [], goals: [goal({ aside: r.whole(0, 20000) })], trips: [trip({ amount: r.whole(1, 9000) })],
      bills: Array.from({ length: r.whole(1, 5) }, () => bill({ amount: r.whole(100, 30000), firstDue: addDays(START, r.whole(0, 40)) })) };
    const payday = m.payday;
    let hand = 400000;
    for (; m.today < payday; m.today = addDays(m.today, 1), days++) {
      for (const b of m.bills) {
        const due = billState(b, m.entries, m.today, payday).next;
        if (due > m.today) continue;
        m.entries.push(entry({ day: m.today, bucket: "bill", billId: b.id, billDue: due, amount: b.amount }));
        hand -= b.amount;
        paid++;
      }
      for (let left = makePlan(m).left; left > 0 && r.chance(0.8); left = makePlan(m).left) {
        const amount = r.chance(0.5) ? left : r.whole(1, left);
        m.entries.push(entry({ day: m.today, amount }));
        hand -= amount;
      }
      const p = makePlan(m);
      assert.equal(p.balance, hand, `person ${n} on ${m.today}`);
      assert.ok(p.short === 0 && p.over === 0 && p.balance >= p.bills + p.savings + p.plans, `person ${n} ran short on ${m.today}: ${JSON.stringify(p)}`);
    }
  }
  assert.ok(days > 6000 && paid > 800, `${days} days, ${paid} bills paid`);
});
