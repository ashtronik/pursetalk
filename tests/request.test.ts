import assert from "node:assert/strict";
import { test } from "node:test";
import { makePlan } from "../server/engine/plan.ts";
import { decide, isWait, next, WAITS } from "../server/engine/request.ts";
import type { Action, RequestStatus } from "../server/engine/types.ts";
import { entry, sample } from "./purse.ts";

const plan = (...a: Parameters<typeof sample>) => makePlan(sample(...a));

test("a want inside today's amount fits, up to the last cent", () => {
  const p = plan({ entries: [entry({ amount: 1150 })] });
  assert.deepEqual(decide(p, 1850, 100), { kind: "fits", leftAfter: 0 });
  assert.equal(decide(p, 1851, 100).kind, "wait");
});

test("a want outside the plan waits, and shows the real effect", () => {
  const d = decide(plan(), 8000, 100);
  assert.deepEqual(d, { kind: "wait", dailyNow: 3000, dailyIfTaken: 2529, part: 3000, touches: { plans: 0, savings: 0, bills: 0, beyond: 0 } });
});

test("a part is offered only when it leaves bills and savings whole", () => {
  const part = (spent: number) => { const d = decide(plan({ entries: [entry({ amount: spent })] }), 8000, 100); return d.kind === "wait" ? d.part : undefined; };
  assert.equal(part(0), 3000);
  assert.equal(part(2900), 100);
  assert.equal(part(2901), null, "under one whole dollar is not worth offering");
  assert.equal(part(3000), null);
  assert.equal(part(9000), null);
  const short = decide(plan({ balance: { amount: 100000, day: "2026-12-29", afterEntry: 0 } }), 8000, 100);
  assert.equal(short.kind === "wait" && short.part, null);
});

test("a big want says what it would eat: trips, then savings, then bills, then money that isn't there", () => {
  const touches = (amount: number, ...e: Parameters<typeof entry>[0][]) => { const d = decide(plan({ entries: e.map(entry) }), amount, 100); return d.kind === "wait" ? d.touches : null; };
  assert.deepEqual(touches(51000), { plans: 0, savings: 0, bills: 0, beyond: 0 });
  assert.deepEqual(touches(51001), { plans: 1, savings: 0, bills: 0, beyond: 0 });
  assert.deepEqual(touches(51000 + 17200 + 500), { plans: 17200, savings: 500, bills: 0, beyond: 0 });
  assert.deepEqual(touches(200000), { plans: 17200, savings: 15000, bills: 108000, beyond: 8800 });
  assert.deepEqual(touches(50000, { amount: 1150 }), { plans: 150, savings: 0, bills: 0, beyond: 0 }, "today's lunch is already gone");
});

test("a plan that is already short blames the new want only for its own part", () => {
  const d = decide(plan({ balance: { amount: 130000, day: "2026-12-29", afterEntry: 0 } }), 6000, 100);
  assert.deepEqual(d.kind === "wait" && d.touches, { plans: 6000, savings: 0, bills: 0, beyond: 0 });
  const more = decide(plan({ balance: { amount: 130000, day: "2026-12-29", afterEntry: 0 } }), 8000, 100);
  assert.deepEqual(more.kind === "wait" && more.touches, { plans: 7000, savings: 1000, bills: 0, beyond: 0 });
});

test("the wait lengths are the six agreed ones", () => {
  assert.deepEqual(WAITS, [0, 10, 60, 180, 600, 1440]);
  assert.equal(isWait(180), true);
  for (const bad of [1, -10, 181, "180", null]) assert.equal(isWait(bad), false, String(bad));
});

test("every step of a request: what is allowed, what is refused", () => {
  const now = 1_000_000, running = now + 1, over = now;
  const rows: [RequestStatus, Action, number | null, boolean, string][] = [
    ["open", "take", null, true, "taken"], ["open", "take", null, false, "doesn't fit"], ["open", "part", null, false, "part"], ["open", "wait", null, false, "waiting"],
    ["open", "urgent", null, false, "urgent"], ["open", "drop", null, false, "dropped"], ["open", "keep", null, false, "not waiting"],
    ["waiting", "take", running, true, "still waiting"], ["waiting", "take", running, false, "still waiting"], ["waiting", "keep", running, false, "still waiting"], ["waiting", "part", running, false, "not open"], ["waiting", "wait", running, false, "not open"],
    ["waiting", "urgent", running, false, "urgent"], ["waiting", "drop", running, false, "dropped"],
    ["waiting", "take", over, false, "taken"], ["waiting", "keep", over, false, "kept"], ["waiting", "urgent", over, false, "urgent"], ["waiting", "drop", over, false, "dropped"],
  ];
  for (const [status, action, endsAt, fits, want] of rows) {
    const got = next({ status, endsAt }, action, { now, fits });
    assert.equal(got.ok ? got.status : got.why, want, `${status} + ${action} (${endsAt === running ? "running" : endsAt === over ? "over" : "no clock"})`);
  }
  for (const done of ["taken", "part", "urgent", "dropped", "kept"] as const) for (const action of ["take", "part", "wait", "urgent", "drop", "keep"] as const) assert.deepEqual(next({ status: done, endsAt: over }, action, { now, fits: true }), { ok: false, why: "already decided" });
});
