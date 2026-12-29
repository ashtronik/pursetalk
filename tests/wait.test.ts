import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { openDb } from "../server/db/open.ts";
import { Purse, Refused } from "../server/db/store.ts";
import { Clock, DAY, folder, HOUR, key, samplePurse } from "./db.ts";

const refused = (code: string) => (e: unknown) => e instanceof Refused && e.code === code;
const phones = { name: "Headphones", amount: 8000, said: "I want 80 for new headphones" };

test("the whole main moment: ask, wait 3 hours, take it", () => {
  const { purse, clock } = samplePurse(), { id, decision } = purse.ask(key(), phones);
  assert.equal(decision.kind, "wait");
  const { endsAt } = purse.answer(key(), id, "wait");
  assert.equal(endsAt, clock.now + 3 * HOUR);
  clock.now += 3 * HOUR - 1;
  assert.equal(purse.waiting()!.ready, false);
  assert.throws(() => purse.answer(key(), id, "take"), refused("still waiting"));
  assert.equal(purse.history().length, 0);
  clock.now += 1;
  assert.equal(purse.waiting()!.ready, true);
  const { entryId } = purse.answer(key(), id, "take");
  assert.equal(purse.waiting(), null);
  assert.equal(purse.plan().daily, 2529);
  assert.deepEqual(purse.history().map((e) => [e.id, e.name, e.amount, e.bucket, e.rule]), [[entryId, "Headphones", 8000, "extra", "Waited 3 hours, then taken"]]);
});

test("not needing it after the wait is counted as kept, this month only", () => {
  const { purse, clock } = samplePurse(), { id } = purse.ask(key(), phones);
  purse.answer(key(), id, "wait");
  assert.throws(() => purse.answer(key(), id, "keep"), refused("still waiting"));
  clock.now += 3 * HOUR;
  purse.answer(key(), id, "keep");
  assert.deepEqual([purse.kept().total, purse.kept().list.map((k) => k.name), purse.plan().daily], [8000, ["Headphones"], 3000]);
  clock.now += 5 * DAY;
  assert.equal(purse.kept().total, 0, "a new month starts again");
  assert.deepEqual(purse.pastRequests().map((r) => [r.said, r.status]), [[phones.said, "kept"]], "but it is still remembered");
});

test("stopping the clock early spends nothing and isn't counted as kept", () => {
  const { purse } = samplePurse(), { id } = purse.ask(key(), phones);
  purse.answer(key(), id, "wait");
  purse.answer(key(), id, "drop");
  assert.deepEqual([purse.waiting(), purse.kept().total, purse.plan().daily, purse.history().length], [null, 0, 3000, 0]);
});

test("urgent always works, during a wait and even when money is short, and remembers why", () => {
  const { purse } = samplePurse(), { id } = purse.ask(key(), { ...phones, amount: 400000 });
  assert.throws(() => purse.answer(key(), id, "urgent"), refused("bad-input"), "it asks why first");
  purse.answer(key(), id, "wait");
  purse.answer(key(), id, "urgent", { reason: "Mine broke and I need them for work" });
  assert.equal(purse.waiting(), null);
  assert.equal(purse.history()[0]!.reason, "Mine broke and I need them for work");
  assert.equal(purse.pastRequests()[0]!.reason, "Mine broke and I need them for work");
  assert.ok(purse.plan().short > 0);
});

test("a want that fits is taken from today's amount, but only while it still fits", () => {
  const { purse } = samplePurse(), tea = purse.ask(key(), { name: "Tea", amount: 2000, said: "tea" });
  assert.deepEqual(tea.decision, { kind: "fits", leftAfter: 1000 });
  purse.add(key(), [{ name: "Lunch", amount: 1500 }]);
  assert.throws(() => purse.answer(key(), tea.id, "take"), refused("doesn't fit"), "lunch came in between");
  purse.remove(key(), purse.history()[0]!.id);
  purse.answer(key(), tea.id, "take");
  assert.deepEqual([purse.plan().left, purse.history()[0]!.rule], [1000, "Fitted today’s amount"]);
});

test("a part can't be more than what is left now", () => {
  const { purse } = samplePurse(), { id } = purse.ask(key(), phones);
  assert.throws(() => purse.answer(key(), id, "part", { part: 3001 }), refused("doesn't fit"));
  assert.throws(() => purse.answer(key(), id, "part"), refused("bad-input"));
  purse.answer(key(), id, "part", { part: 3000 });
  assert.deepEqual([purse.plan().left, purse.plan().daily, purse.plan().bills, purse.plan().savings], [0, 3000, 108000, 15000]);
  assert.equal(purse.history()[0]!.name, "Headphones, part");
});

test("one wait at a time, and a new want closes one that was never answered", () => {
  const { purse } = samplePurse(), a = purse.ask(key(), phones), b = purse.ask(key(), { ...phones, name: "Speaker" });
  assert.throws(() => purse.answer(key(), a.id, "wait"), refused("already decided"));
  purse.answer(key(), b.id, "wait");
  const c = purse.ask(key(), { ...phones, name: "Shoes" });
  assert.throws(() => purse.answer(key(), c.id, "wait"), refused("one-wait"));
  assert.equal(purse.waiting()!.name, "Speaker", "the running wait is untouched");
});

test("a new wait length never changes a wait that is running", () => {
  const { purse, clock } = samplePurse(), { id } = purse.ask(key(), phones), { endsAt } = purse.answer(key(), id, "wait");
  purse.settings(key(), { waitMinutes: 10 });
  assert.equal(purse.waiting()!.endsAt, endsAt);
  clock.now += 11 * 60_000;
  assert.throws(() => purse.answer(key(), id, "take"), refused("still waiting"));
});

test("waiting switched off goes straight to the decision; the demo waits 20 seconds", () => {
  const off = samplePurse({ waitMinutes: 0 }), a = off.purse.ask(key(), phones);
  off.purse.answer(key(), a.id, "wait");
  assert.equal(off.purse.waiting()!.ready, true);
  off.purse.answer(key(), a.id, "take");
  assert.equal(off.purse.history()[0]!.rule, "Taken from the whole month");
  const demo = samplePurse({ demo: true }), b = demo.purse.ask(key(), phones);
  assert.equal(demo.purse.answer(key(), b.id, "wait").endsAt, demo.clock.now + 20_000);
});

test("the same tap sent twice counts once, and its answer is the same", () => {
  const { purse, clock } = samplePurse(), once = key(), items = [{ name: "Lunch", amount: 1150 }];
  assert.deepEqual(purse.add(once, items), purse.add(once, items));
  assert.equal(purse.history().length, 1);
  assert.throws(() => purse.add(once, [{ name: "Lunch", amount: 9999 }]), refused("key-reused"), "a different action can't hide behind an old tap");
  const { id } = purse.ask(key(), phones), wait = key(), take = key();
  assert.deepEqual(purse.answer(wait, id, "wait"), purse.answer(wait, id, "wait"));
  clock.now += 3 * HOUR;
  assert.deepEqual(purse.answer(take, id, "take"), purse.answer(take, id, "take"));
  assert.throws(() => purse.answer(key(), id, "take"), refused("already decided"), "a second tap with a new key");
  assert.equal(purse.history().filter((e) => e.name === "Headphones").length, 1);
});

test("a refused action can be tried again with the same key", () => {
  const { purse, clock } = samplePurse(), { id } = purse.ask(key(), phones), take = key();
  purse.answer(key(), id, "wait");
  assert.throws(() => purse.answer(take, id, "take"), refused("still waiting"));
  clock.now += 3 * HOUR;
  assert.ok(purse.answer(take, id, "take").entryId);
});

/** Runs a few lines in a separate program on the same file, as a second server or a crashed one would. */
function other(dir: string, code: string): Promise<{ out: string; signal: string | null }> {
  const from = (f: string) => JSON.stringify(new URL(`../server/db/${f}`, import.meta.url).href);
  const full = `import { openDb } from ${from("open.ts")}; import { Purse } from ${from("store.ts")}; const db = openDb(${JSON.stringify(join(dir, "purse.db"))}); const purse = (id, now) => new Purse(db, id, () => now); ${code}`;
  return new Promise((done, fail) => {
    const p = spawn(process.execPath, ["--input-type=module", "-e", full], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += String(d)));
    p.stderr.on("data", (d) => (out += String(d)));
    p.on("error", fail);
    p.on("close", (_, signal) => done({ out, signal }));
  });
}

test("a wait survives the server being killed without warning", async (t) => {
  const dir = folder(t), clock = new Clock(), db = openDb(join(dir, "purse.db")), { id: user } = samplePurse({}, db, clock);
  db.close();
  const killed = await other(dir, `const p = purse(${user}, ${clock.now}); const { id } = p.ask("k1", ${JSON.stringify(phones)}); p.answer("k2", id, "wait"); process.kill(process.pid, "SIGKILL"); await new Promise(() => setTimeout(() => {}, 9999));`);
  assert.equal(killed.signal, "SIGKILL", killed.out);
  const again = new Purse(openDb(join(dir, "purse.db")), user, clock.read);
  assert.equal(again.waiting()!.endsAt, clock.now + 3 * HOUR);
  assert.equal(again.waiting()!.name, "Headphones");
  clock.now += 30 * DAY;
  assert.equal(again.waiting()!.ready, true, "asleep for a month");
  again.answer(key(), again.waiting()!.id, "take");
  assert.equal(again.history().length, 1);
});

test("five programs pressing Take it at the same moment: one purchase", async (t) => {
  const dir = folder(t), clock = new Clock(), db = openDb(join(dir, "purse.db")), { id: user, purse } = samplePurse({}, db, clock), { id } = purse.ask(key(), phones);
  purse.answer(key(), id, "wait");
  const at = Date.now() + 1200;
  const runs = await Promise.all([1, 2, 3, 4, 5].map((n) => other(dir, `await new Promise((go) => setTimeout(go, ${at} - 20 - Date.now())); while (Date.now() < ${at}); try { purse(${user}, ${clock.now + 3 * HOUR}).answer("t${n}", ${id}, "take"); console.log("TOOK"); } catch (e) { console.log(e.code); }`)));
  assert.deepEqual(runs.map((r) => r.out.trim()).sort(), ["TOOK", "already decided", "already decided", "already decided", "already decided"]);
  assert.equal(purse.history().length, 1);
});
