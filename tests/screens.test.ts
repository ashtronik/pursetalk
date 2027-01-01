import assert from "node:assert/strict";
import { test } from "node:test";
import { makeFlow, makePlan } from "../server/engine/plan.ts";
import { PATHS } from "../shared/paths.ts";
import { demo, reads, setup, signedIn, signIn, site, type State } from "./browser.ts";

type Full = State & { flow: { from: string; received: number; out: number; categories: [string, number][]; in: { name: string }[] }; pay: { day: string; later: boolean } | null };
const full = (b: unknown) => b as Full;
const DAY = 86_400_000;

test("money in and money out cover the same dates and add up", async (t) => {
  const s = await site(t), b = await demo(s), { flow, entries } = full((await b.get("/api/me")).body);
  assert.deepEqual([flow.from, flow.received, flow.in.map((e) => e.name)], ["2026-12-15", 260_000, ["Salary"]]);
  assert.equal(flow.out, 2500 + 1400 + 3420);
  assert.equal(flow.categories.reduce((n, c) => n + c[1], 0), flow.out);
  assert.deepEqual(flow.categories.map((c) => c[1]), flow.categories.map((c) => c[1]).sort((x, y) => y - x));
  await b.do("remove", { id: entries.find((e) => e.name === "Groceries")!.id });
  assert.equal(full((await b.get("/api/me")).body).flow.out, 2500 + 1400, "a deleted entry is not money out");
});

test("without any pay written down, money out starts at the last payday", () => {
  const m = { today: "2027-01-20", payday: "2027-01-15", balance: { amount: 0, day: "2027-01-01", afterEntry: 0 }, entries: [], bills: [], goals: [], trips: [] };
  assert.equal(makeFlow(m, makePlan(m)).from, "2026-12-15", "that pay is still being asked for");
  assert.equal(makeFlow({ ...m, today: "2027-01-10" }, makePlan({ ...m, today: "2027-01-10" })).from, "2026-12-15");
});

test("payday is asked about on the day, stays quiet after 'Not yet', and comes back the next day", async (t) => {
  const s = await site(t), b = await demo(s, { payday: "2026-12-30" });
  assert.equal(full((await b.get("/api/me")).body).pay, null);
  s.clock.now += DAY / 2 + DAY / 4; // still inside the demo's 24 hours
  const asked = full((await b.do("summary")).body);
  assert.deepEqual(asked.pay, { day: "2026-12-30", later: false });
  assert.match(asked.messages.at(-1)!.text, /Payday is today\. Is your pay in\?/);
  assert.doesNotMatch(asked.messages.at(-1)!.text, /Pause a bill/);
  assert.equal(full((await b.do("pay.later")).body).pay?.later, true);
});

test("'Not yet' is over the next day, and pay ends the question", async (t) => {
  const s = await site(t), b = await signIn(s, "later");
  await b.post("/api/setup", setup({ payday: "2026-12-30", bills: [] }));
  s.f.on("/authenticate", signedIn("later", "r2"));
  s.clock.now += DAY;
  assert.equal(full((await b.do("pay.later")).body).pay?.later, true);
  s.clock.now += DAY;
  assert.deepEqual(full((await b.get("/api/me")).body).pay, { day: "2026-12-30", later: false });
  const paid = full((await b.do("pay", { amount: 260_000, day: "2026-12-31" })).body);
  assert.equal(paid.pay, null);
  assert.match(paid.messages.at(-1)!.text, /^Your pay of \$2,600\.00 is written down\. You have \$[\d,.]+ a day until Jan 30\.$/);
});

test("the typed form writes an entry and a reply once, however often it is sent", async (t) => {
  const s = await site(t), b = await demo(s), before = (await b.get("/api/me")).body.messages!.length;
  for (let n = 0; n < 2; n++) await b.do("write", { name: "Bread", amount: 350 }, "same-tap");
  const { entries, messages } = (await b.get("/api/me")).body;
  assert.equal(entries!.filter((e) => e.name === "Bread").length, 1);
  assert.equal(messages!.length, before + 1);
  assert.equal((await b.do("write", { name: "Bread", amount: 1.5 })).status, 400);
  assert.equal((await b.get("/api/me")).body.messages!.length, before + 1, "a refused form leaves nothing behind");
});

test("'Did you pay your bill?' is only written down after a yes, and only by its owner", async (t) => {
  const s = await site(t), b = await demo(s), other = await demo(s);
  s.f.on("/gemini", reads([{ kind: "bill_paid", name: "Cloud Pro", amount: 20, match: "Claude Pro" }]));
  const asked = (await b.note("I paid Cloud Pro 20")).body.messages!.at(-1)!;
  assert.ok(asked.data.confirm, asked.text);
  const count = async () => (await b.get("/api/me")).body.entries!.filter((e) => e.name === "Claude Pro").length;
  assert.equal(await count(), 0);
  assert.equal((await other.do("confirm", { id: asked.id, yes: true })).status, 404);
  await b.do("confirm", { id: asked.id, yes: false });
  assert.equal(await count(), 0);
  await b.do("confirm", { id: asked.id, yes: true });
  assert.equal(await count(), 1);
});

test("a want on the table comes with the words that answer it", async (t) => {
  const s = await site(t), b = await demo(s), { asking } = (await b.do("check", { name: "Headphones", amount: 8000 })).body as unknown as { asking: { lines: string[]; decision: { kind: string } } };
  assert.equal(asking.decision.kind, "wait");
  assert.match(asking.lines.join(" "), /That is more than/);
});

test("every page opens the app, and an unknown address says so with a 404", async (t) => {
  const s = await site(t), b = s.browser();
  for (const path of PATHS) {
    const r = await b.go("GET", path, undefined, { accept: "text/html" });
    assert.equal(r.status, 200, path);
    assert.match(await r.raw.text(), /id="root"/, path);
  }
  const lost = await b.go("GET", "/no-such-page", undefined, { accept: "text/html" });
  assert.equal(lost.status, 404);
  assert.match(await lost.raw.text(), /id="root"/);
  assert.match(lost.raw.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  assert.equal((await b.get("/no-such-file.js")).raw.headers.get("content-type")?.startsWith("text/plain"), true);
});

test("a late yes to 'Did you pay your bill?' never pays the next month too", async (t) => {
  const s = await site(t), b = await demo(s), paid = async () => (await b.get("/api/me")).body.entries!.filter((e) => e.name === "Claude Pro" && !e.deleted).length;
  s.f.on("/gemini", reads([{ kind: "bill_paid", name: "Cloud Pro", amount: 20, match: "Claude Pro" }]));
  const asked = (await b.note("I paid Cloud Pro 20")).body.messages!.at(-1)!, bill = (await b.get("/api/me")).body.bills!.find((x) => x.name === "Claude Pro")!;
  s.clock.now += 1000;
  const entry = (await b.do("bill.pay", { id: bill.id })).body.entries!.find((e) => e.name === "Claude Pro")!;
  const late = (await b.do("confirm", { id: asked.id, yes: true })).body;
  assert.equal(await paid(), 1);
  assert.match(late.messages!.at(-1)!.text, /already written down/);
  await b.do("remove", { id: entry.id });
  await b.do("confirm", { id: asked.id, yes: true });
  assert.equal(await paid(), 1, "a payment that was taken back doesn't stand in the way");
});
