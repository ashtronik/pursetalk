import assert from "node:assert/strict";
import { hkdfSync } from "node:crypto";
import test from "node:test";
import { unlock } from "../server/connectors/lock.ts";
import { checkup } from "../server/extras/checkup.ts";
import { makeReport, monthToShow, reportLook } from "../server/extras/report.ts";
import { totals } from "../server/engine/plan.ts";
import { sample as demoMoney } from "../shared/sample.ts";
import { checkupLines, planWith } from "../web/src/words.ts";
import type { State as Whole } from "../web/src/api.ts";
import { demo, signIn, site, TODAY, setup, type Browser } from "./browser.ts";
import { DAY, key, newPurse, samplePurse } from "./db.ts";
import { json } from "./fake.ts";
import { bill, entry } from "./purse.ts";
import { randomFrom } from "./random.ts";

const MONTH = "2026-12", box = (s: Awaited<ReturnType<typeof site>>) => s.f.on("POST /box/2.0/folders", json({ id: "5" }, 201));
const whole = async (b: Browser) => (await b.get("/api/me")).body as unknown as Whole;
/** The locked file as it was sent to Box. */
const sent = (body: Buffer) => { const at = body.indexOf("\r\n\r\n", body.indexOf('name="file"')) + 4; return body.subarray(at, body.lastIndexOf("\r\n--")); };

// Subscription check-up

test("a check-up adds up months and years, and what a price rise costs", () => {
  const c = checkup([bill({ name: "TV", amount: 1799, was: 1549, kind: "sub" }), bill({ name: "Claude Pro", amount: 2000, kind: "sub" }), bill({ name: "Gym", amount: 2901, kind: "sub" }), bill({ name: "Rent" })]);
  assert.deepEqual([c.month, c.year, c.active], [6700, 80400, 3]);
  assert.deepEqual(c.rows.map((r) => [r.name, r.year, r.more]), [["TV", 21588, 3000], ["Claude Pro", 24000, 0], ["Gym", 34812, 0]]);
});

test("paused subscriptions stay in the list and out of the total", () => {
  const c = checkup([bill({ amount: 1000, kind: "sub" }), bill({ amount: 500, kind: "sub", paused: true })]);
  assert.deepEqual([c.rows.length, c.active, c.month, c.year], [2, 1, 1000, 12000]);
  assert.deepEqual(checkup([]), { rows: [], active: 0, month: 0, year: 0 });
});

test("the forecast of a pause is what really happens, and it says by when to cancel", async (t) => {
  const s = await site(t), b = await demo(s), before = await whole(b), subs = before.bills.filter((x) => x.kind === "sub"), gym = subs.find((x) => x.name === "Gym")!;
  const pause = new Set([gym.id]), then = planWith(before, { paused: pause });
  assert.deepEqual([before.plan.daily, then.daily], [3000, 3170]);
  assert.deepEqual(checkupLines(before, pause), { result: "Pausing Gym frees $348.12 a year. Your daily amount goes from $30.00 to $31.70.", cancel: ["Cancel with Gym before Jan 12, or it will still charge you."], button: "Pause Gym" });
  const r = await b.do("check-up", { pause: [gym.id], keep: subs.filter((x) => x !== gym).map((x) => x.id) }), after = r.body as unknown as Whole;
  assert.deepEqual([r.status, after.plan.daily], [200, then.daily]);
  assert.deepEqual(after.bills.filter((x) => x.paused).map((x) => x.name), ["Gym"]);
  assert.ok(after.bills.every((x) => !x.worried), "the question about the gym is answered");
  assert.equal(checkupLines(after, pause).button, "Keep it this way");
  const back = checkupLines(after, new Set());
  assert.deepEqual([back.button, back.cancel], ["Put Gym back", []]);
  assert.match(back.result, /^Gym costs \$348\.12 a year\. Your daily amount goes from \$31\.70 to \$30\.00\.$/);
  assert.equal(((await b.do("check-up", { pause: [], keep: subs.map((x) => x.id) })).body as unknown as Whole).plan.daily, 3000);
});

test("pausing two counts both, and a date that has come says so", async (t) => {
  const s = await site(t), b = await demo(s, { bills: demoMoney(TODAY, "USD").bills.map((x) => (x.name === "TV streaming" ? { ...x, nextDue: TODAY } : x)) });
  const now = await whole(b), id = (n: string) => now.bills.find((x) => x.name === n)!.id, lines = checkupLines(now, new Set([id("TV streaming"), id("Gym")]));
  assert.match(lines.result, /^Pausing 2 subscriptions frees \$564\.00 a year\./);
  assert.deepEqual([lines.button, lines.cancel], ["Pause 2 subscriptions", ["Cancel with TV streaming now: it is due today.", "Cancel with Gym before Jan 12, or it will still charge you."]]);
});

test("a check-up touches only the person's own subscriptions, all or nothing", () => {
  const a = samplePurse(), other = samplePurse({}, a.db), p = a.purse, sub = a.bills["Gym"]!, paused = () => p.bills().filter((b) => b.paused).length;
  for (const wrong of [other.bills["Gym"]!, a.bills["Rent"]!, 9999]) assert.throws(() => p.checkUp(key(), [sub, wrong], []), /not-found/);
  assert.throws(() => p.checkUp(key(), [sub], [sub]), "not both");
  assert.equal(paused(), 0, "nothing was changed by a refused one");
  p.checkUp("once", [sub], []);
  p.pauseBill(key(), sub, false);
  p.checkUp("once", [sub], []);
  assert.equal(paused(), 0, "the same tap counts once");
});

// Monthly report

test("a report's parts always add up, and only hold its own month", () => {
  const { whole: some, pick } = randomFrom(7);
  for (let n = 0; n < 500; n++) {
    const all = Array.from({ length: some(0, 40) }, () => { const bucket = pick(["daily", "extra", "bill", "trip", "income"] as const); return entry({ amount: some(1, 99999), day: pick(["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01"]), bucket, category: bucket === "bill" ? "Bills" : pick(["Food", "Gifts", "Bills"]) }); });
    const report = makeReport(MONTH, all, []), own = all.filter((e) => e.day.startsWith(MONTH));
    assert.deepEqual([report.in, report.out, report.entries.length], [totals(own).in, totals(own).out, own.length]);
    assert.equal(report.categories.reduce((s, c) => s + c[1], 0) + report.bills, report.out);
    assert.ok(report.categories.every((c, i, l) => c[0] !== "Bills" && (!i || l[i - 1]![1] >= c[1])), "largest first, bills on their own");
  }
});

test("early in a month the finished month is shown first", () => {
  const months = ["2027-01", "2026-12", "2026-10"];
  assert.equal(monthToShow(months, "2027-01-02"), "2026-12");
  assert.equal(monthToShow(months, "2027-01-11"), "2027-01");
  assert.equal(monthToShow(months, "2027-03-02"), "2027-01", "nothing newer: the newest there is");
  assert.equal(monthToShow([], "2027-01-02"), null);
});

test("nothing a person typed can become code in the report", () => {
  const nasty = `<img src=x onerror="alert(1)">'&`, page = reportLook().page({ report: makeReport(MONTH, [entry({ name: nasty, category: nasty, day: "2026-12-02" })], [{ name: nasty, amount: 5 }]), who: { name: nasty, currency: "USD", today: TODAY } });
  assert.ok(!page.includes("<img") && page.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;"));
  assert.ok(!/ (?:style|on\w+)="/.test(page), "the page's own rules refuse inline styles and handlers");
});

test("a report is locked before Box gets it, and opens only in the app for its owner", async (t) => {
  const s = await site(t), b = await demo(s), other = await demo(s);
  const look = await b.get(`/api/report/${MONTH}`);
  assert.deepEqual([look.status, look.body["month"], look.body["saved"]], [200, MONTH, false]);
  assert.equal((await b.get(`/api/report/${MONTH}/file`)).status, 404, "not saved yet");
  box(s).on("/upload/files/content", json({ entries: [{ id: "r1" }] }, 201));
  assert.equal((await b.do("report", { month: MONTH })).status, 200);
  await s.app.chores();
  const up = s.f.calls("/upload/files/content");
  assert.equal(up.length, 1);
  assert.ok(!/December|Groceries|Dana|2026-12/.test(up[0]!.body.toString("latin1")), "neither the file nor its name says anything");
  s.f.on("GET /box/2.0/files/r1/content", { body: Buffer.from(sent(up[0]!.body)) });
  const open = await b.get(`/api/report/${MONTH}/file`), html = await open.raw.text(), rules = open.raw.headers.get("content-security-policy")!;
  assert.equal(open.status, 200);
  assert.equal(s.f.calls("GET /box/2.0/files/r1").length, 1, "it came back from Box");
  assert.ok(html.includes("December 2026") && html.includes("Groceries") && html.includes("$145.00"));
  assert.match(rules, /default-src 'none'/);
  assert.match(rules, /sandbox allow-scripts allow-modals/);
  assert.ok(!/unsafe|allow-same-origin/.test(rules));
  assert.equal((await other.get(`/api/report/${MONTH}/file`)).status, 404, "another visitor has no such report");
  assert.equal((await s.browser().get(`/api/report/${MONTH}/file`)).status, 401);
  assert.equal((await b.get(`/api/report/${MONTH}`)).body["saved"], true);
});

test("saving again without a change sends nothing; a change makes a new file and the old one can't be opened", async (t) => {
  const s = await site(t), b = await demo(s);
  box(s).on("/upload/files/content", json({ entries: [{ id: "r1" }] }, 201), json({ entries: [{ id: "r2" }] }, 201));
  await b.do("report", { month: MONTH });
  await s.app.chores();
  await b.do("report", { month: MONTH });
  await s.app.chores();
  const ups = () => s.f.calls("/upload/files/content").map((c) => Buffer.from(sent(c.body)));
  assert.equal(ups().length, 1);
  await b.do("add", { items: [{ name: "Cinema", amount: 1200 }] });
  assert.equal((await b.get(`/api/report/${MONTH}`)).body["saved"], false, "it says that the saved one is old");
  await b.do("report", { month: MONTH });
  await s.app.chores();
  assert.equal(ups().length, 2);
  s.f.on("GET /box/2.0/files/r2/content", { body: ups()[1]! });
  assert.ok((await (await b.get(`/api/report/${MONTH}/file`)).raw.text()).includes("Cinema"));
  s.f.on("GET /box/2.0/files/r2/content", { body: ups()[0]! });
  assert.notEqual((await b.get(`/api/report/${MONTH}/file`)).status, 200, "the old copy stays shut");
});

test("with Box down a report still opens, and goes to Box later", async (t) => {
  const s = await site(t), b = await demo(s);
  s.f.on("/box/", { status: 503 });
  assert.equal((await b.do("report", { month: MONTH })).status, 200);
  await s.app.chores();
  assert.equal((await b.get(`/api/report/${MONTH}/file`)).status, 200);
  box(s).on("/upload/files/content", json({ entries: [{ id: "r1" }] }, 201));
  s.clock.now += DAY / 2;
  await s.app.chores();
  s.f.on("GET /box/2.0/files/r1/content", { status: 503 });
  const r = await b.get(`/api/report/${MONTH}/file`);
  assert.deepEqual([r.status, r.body.error], [503, "files-down"]);
});

test("months that make no sense, and empty ones, are refused", async (t) => {
  const s = await site(t), b = await demo(s);
  for (const month of ["2026-13", "2026-1", "x", "2031-01", "2020-01", 12, null]) assert.ok([400, 404].includes((await b.do("report", { month })).status), String(month));
  assert.equal((await b.get("/api/report/2020-01")).status, 404);
  const first = await b.get("/api/report");
  assert.deepEqual([first.status, first.body["month"]], [200, MONTH]);
  const none = await signIn(s, "user_new");
  await none.post("/api/setup", setup({ bills: [] }));
  assert.deepEqual((await none.get("/api/report")).body, { months: [], month: null });
});

test("deleting a person removes their reports and keys", async (t) => {
  const s = await site(t), b = await demo(s);
  await b.do("report", { month: MONTH });
  assert.equal((await b.post("/api/forget", { confirm: "DELETE" })).status, 200);
  assert.equal(s.app.db.prepare("SELECT count(*) AS n FROM reports").get()!["n"], 0);
});

test("a report's key is the person's and its own: neither alone opens it", () => {
  const { db, purse, id } = newPurse();
  purse.add(key(), [{ name: "Lunch", amount: 500 }]);
  const name = purse.saveReport(key(), MONTH).name!, row = db.prepare("SELECT locked, salt FROM reports WHERE user_id = ?").get(id)!, file = db.prepare("SELECT file_key FROM users WHERE id = ?").get(id)!["file_key"] as Uint8Array;
  const salt = row["salt"] as Uint8Array, nothing = new Uint8Array(32), made = (a: Uint8Array, b: Uint8Array) => new Uint8Array(hkdfSync("sha256", a, b, "pursetalk report", 32)), open = (k: Uint8Array) => unlock(k, name, row["locked"] as Uint8Array).toString();
  assert.match(open(made(file, salt)), /Lunch/);
  for (const k of [file, salt, made(file, nothing), made(file, new Uint8Array(0)), made(nothing, salt)]) assert.throws(() => open(k));
});

// The demo

test("the demo has a full month behind it and still gives $30.00 a day", async (t) => {
  assert.ok(demoMoney(TODAY, "USD").entries.length >= 10);
  for (const ahead of [0, 4, 8]) { // the days the judges look
    const s = await site(t);
    s.clock.now += ahead * DAY;
    const today = new Date(s.clock.now).toISOString().slice(0, 10), b = await demo(s, demoMoney(today, "USD")), me = await whole(b), r = await b.get("/api/report");
    assert.equal(me.plan.daily, 3000);
    assert.equal(me.flow.out, 7320, "the older entries stay out of this pay month");
    assert.ok((r.body["report"] as { entries: unknown[] }).entries.length >= 6, `a full report on ${today}`);
  }
});
