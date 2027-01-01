import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { openApp } from "../server/app.ts";
import { sample } from "../shared/sample.ts";
import { Browser, demo, reads, setup, signedIn, signIn, site, SITE, TODAY } from "./browser.ts";
import { DAY, HOUR } from "./db.ts";
import { json } from "./fake.ts";

test("Try it gives a visitor a private purse that looks like the approved preview", async (t) => {
  const s = await site(t), b = s.browser();
  assert.deepEqual([(await b.get("/api/me")).status, (await b.get("/api/me")).body.error], [401, "signed-out"]);
  const r = await b.post("/api/try", setup());
  assert.deepEqual([r.body.user!.name, r.body.user!.demo, r.body.plan!.daily, r.body.talk!.left], ["Dana", true, 3000, 12]);
  assert.deepEqual(r.body.entries!.map((e) => e.name), ["Groceries", "Taxi home", "Birthday present", "Salary", "Dinner with Ada", "Cinema", "Market shopping", "Train ticket", "Pharmacy", "Winter boots", "Bus pass"]);
  assert.equal(r.body.kept!.total, 14500);
  assert.match(r.raw.headers.get("set-cookie")!, /HttpOnly/i);
  assert.match(r.raw.headers.get("set-cookie")!, /SameSite=Lax/i);
  assert.equal(r.raw.headers.get("cache-control"), "no-store");
  assert.ok(!JSON.stringify(r.body).match(/file_key|space|refresh|token/), "nothing internal is sent");
});

test("the demo works in other currencies, also without decimals", async (t) => {
  const s = await site(t);
  for (const currency of ["NGN", "JPY", "KWD", "EUR"]) {
    const b = await demo(s, { ...sample(TODAY, currency), currency }), me = (await b.get("/api/me")).body;
    assert.ok(me.plan!.daily > 0 && me.bills!.length === 6 && me.kept!.total > 0, currency);
  }
});

test("12 visitors at once: each talks, each sees only their own", async (t) => {
  const s = await site(t);
  s.f.on("/gemini", (seen) => {
    const n = Number(/Taxi number (\d+)/.exec(seen.body.toString())?.[1]);
    return reads([{ name: `Taxi ${n}`, amount: 100 + n }]);
  });
  const all = await Promise.all(Array.from({ length: 12 }, () => demo(s)));
  await Promise.all(all.map((b, n) => b.note(`Taxi number ${n} was ${100 + n} dollars`)));
  const seen = await Promise.all(all.map(async (b) => (await b.get("/api/me")).body.entries!.filter((e) => e.name.startsWith("Taxi ") && e.name !== "Taxi home").map((e) => [e.name, e.amount])));
  assert.deepEqual(seen, all.map((_, n) => [[`Taxi ${n}`, (100 + n) * 100]]));
});

test("one visitor can't touch another's things by number", async (t) => {
  const s = await site(t), a = await demo(s), b = await demo(s), mine = (await a.get("/api/me")).body, entry = mine.entries![0]!, said = (await a.note("Lunch was 11.50")).body.messages!.at(-1)!;
  for (const [what, more] of [["remove", { id: entry.id }], ["edit", { id: entry.id, name: "x", amount: 1, category: "Food", cash: false }], ["bill.remove", { id: mine.bills![0]!.id }], ["bill.pay", { id: mine.bills![0]!.id }]] as const)
    assert.deepEqual([(await b.do(what, more)).status, what], [404, what]);
  assert.equal((await b.get(`/api/sound/${said.id}/0`)).status, 404);
  assert.equal((await b.get(`/api/file/${entry.id}`)).status, 404);
  assert.equal((await a.get("/api/me")).body.entries!.length, mine.entries!.length + 1);
});

test("a demo ends after 24 hours and leaves nothing behind, also at Pinecone", async (t) => {
  const s = await site(t), b = await demo(s), before = s.f.calls("/vectors/delete").length;
  s.clock.now += DAY - HOUR;
  await s.app.chores();
  assert.equal((await b.get("/api/me")).status, 200);
  s.clock.now += 2 * HOUR;
  assert.equal((await b.get("/api/me")).status, 401);
  await s.app.chores();
  assert.equal(s.app.db.prepare("SELECT count(*) AS n FROM users").get()!["n"], 0);
  assert.equal(s.f.calls("/vectors/delete").length, before + 1);
});

test("the whole want: ask, wait, two tabs press Take it, one purchase", async (t) => {
  const s = await site(t), b = await demo(s);
  s.f.on("/gemini", reads([{ kind: "want", name: "Headphones", amount: 80 }]));
  const asked = (await b.note("I want 80 for headphones")).body;
  assert.equal(asked.asking!.decision.kind, "wait");
  const id = asked.asking!.id, waiting = (await b.do("answer", { id, action: "wait" })).body;
  assert.match(waiting.messages!.at(-1)!.text, /ask you again about Headphones/);
  assert.equal(waiting.waiting!.ready, false);
  assert.deepEqual([(await b.do("answer", { id, action: "take" })).status], [409]);
  s.clock.now += 21_000;
  assert.equal((await b.get("/api/me")).body.waiting!.ready, true);
  const [one, two] = await Promise.all([b.do("answer", { id, action: "take" }, "tab1"), b.do("answer", { id, action: "take" }, "tab2")]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  const again = await b.do("answer", { id, action: "take" }, one.status === 200 ? "tab1" : "tab2");
  assert.equal(again.status, 200, "the same tap again is fine");
  assert.equal(again.body.entries!.filter((e) => e.name === "Headphones").length, 1);
  assert.equal(again.body.messages!.filter((m) => /Recorded/.test(m.text)).length, 1);
  await s.app.chores();
  assert.ok(s.f.calls("/upsert").some((c) => c.body.includes("headphones")), "it is remembered for next time");
});

test("every other button works through the same door, and a wrong one is refused", async (t) => {
  const s = await site(t), b = await demo(s), me = (await b.get("/api/me")).body, id = me.entries![0]!.id, bill = me.bills![0]!.id;
  const steps: [string, object, number?][] = [
    ["add", { items: [{ name: "Tea", amount: 200 }] }], ["edit", { id, name: "Food shop", amount: 3000, category: "Food", cash: true }], ["remove", { id }], ["restore", { id }], ["balance", { amount: 200000 }],
    ["bill.add", { name: "Water", amount: 1000, nextDue: "2027-01-04", kind: "bill" }], ["bill.edit", { id: bill, name: "Rent", amount: 90000, nextDue: "2027-01-02", kind: "bill" }], ["bill.pay", { id: bill }], ["bill.pause", { id: bill, paused: true }],
    ["bill.worry", { id: bill, answer: "keep" }], ["bill.remove", { id: bill }], ["bill.restore", { id: bill }], ["goal.add", { name: "Bike", target: 50000 }], ["trip.add", { name: "Pharmacy", items: "", amount: 1000 }], ["check", { name: "Shoes", amount: 5000 }],
    ["settings", { waitMinutes: 60, voice: false }], ["balance", { amount: -1 }, 400], ["settings", { waitMinutes: 7 }, 400], ["add", { items: "x" }, 400], ["fly", {}, 400], ["edit", { id: 1.5 }, 404],
  ];
  for (const [what, more, status = 200] of steps) assert.deepEqual([what, (await b.do(what, more)).status], [what, status]);
  assert.equal((await b.post("/api/do", { what: "add", items: [{ name: "x", amount: 1 }] })).status, 400, "a key is needed");
  assert.equal((await b.go("POST", "/api/do", Buffer.from("{oops"), { "content-type": "application/json" })).status, 400);
});

test("limits: 12 messages for a visitor, and a busy AI doesn't use one up", async (t) => {
  const s = await site(t), b = await demo(s);
  s.f.on("/gemini", { status: 503 });
  const busy = await b.note("Lunch was 11.50", "again");
  assert.deepEqual([busy.status, busy.body.error, (await b.get("/api/me")).body.talk!.left], [503, "ai-busy", 12]);
  s.f.on("/gemini", reads([{ amount: 11.5 }]));
  s.clock.now += 61_000;
  assert.equal((await b.note("Lunch was 11.50", "again")).status, 200);
  for (let n = 0; n < 11; n++) {
    s.clock.now += 10_000;
    assert.equal((await b.note("Lunch was 11.50")).status, 200);
  }
  const last = await b.note("Lunch was 11.50");
  assert.deepEqual([last.status, last.body.error], [429, "limit"]);
  assert.equal((await b.do("add", { items: [{ name: "Tea", amount: 200 }] })).status, 200, "the form still works");
  s.clock.now += 16 * HOUR;
  assert.equal((await b.get("/api/me")).body.talk!.left, 12, "a new day");
});

test("limits: one address can't start demos without end", async (t) => {
  const s = await site(t), codes: number[] = [];
  for (let n = 0; n < 22; n++) codes.push((await s.browser("9.9.9.9").post("/api/try", setup())).status);
  assert.deepEqual([codes.filter((c) => c === 200).length, codes.at(-1)], [20, 429]);
  assert.equal((await s.browser("9.9.9.8").post("/api/try", setup())).status, 200);
});

test("visitors in the EEA, the UK and Switzerland never reach Google", async (t) => {
  const s = await site(t);
  s.f.on("/openrouter", json({ choices: [{ message: { content: '{"items":[{"kind":"spent","name":"Lunch","amount":11.5,"times":1,"cash":false,"category":"Food","match":""}],"question":"none","past":0}' } }] }));
  const from: [string, string][] = [["DE", "Africa/Lagos"], ["NG", "Europe/Paris"], ["GB", "Europe/London"], ["CH", "Europe/Zurich"], ["XX", "Africa/Lagos"], ["NG", "UTC"], ["NG", "Atlantic/Canary"]];
  for (const [country, zone] of from) assert.equal((await (await demo(s, { country, zone })).note("Lunch was 11.50")).status, 200, `${country} ${zone}`);
  assert.equal(s.f.calls("/gemini").length, 0);
  assert.equal(s.f.calls("/openrouter").length, from.length);
  await (await demo(s, { country: "US", zone: "America/New_York" })).note("Lunch was 11.50");
  assert.equal(s.f.calls("/gemini").length, 1);
});

test("voice: speech in, an answer out, and each sentence can be heard", async (t) => {
  const s = await site(t), b = await demo(s), sound = Buffer.alloc(5000, 1), hears = (transcript: string, duration = 4) => s.f.on("/v1/listen", json({ metadata: { duration }, results: { channels: [{ alternatives: [{ transcript }] }] } }));
  const speak = (body: Buffer, type = "audio/webm;codecs=opus", key = `v${++Browser.n}`) => b.go("POST", `/api/voice?key=${key}`, body, { "content-type": type });
  hears("Lunch was 11.50");
  const a = await speak(sound, "audio/mp4; codecs=mp4a.40.2", "same");
  assert.deepEqual([a.status, a.body.messages!.at(-2)!.text, a.body.messages!.at(-1)!.data.lines[0]], [200, "Lunch was 11.50", "Written down."]);
  await speak(sound, "audio/mp4", "same");
  assert.equal(s.f.calls("/v1/listen").length, 1, "the same recording is heard once");
  assert.match(s.f.calls("/v1/listen")[0]!.path, /keyterm=Claude Pro/);
  const id = a.body.messages!.at(-1)!.id, clip = await b.get(`/api/sound/${id}/1`);
  assert.deepEqual([clip.status, clip.raw.headers.get("content-type")], [200, "audio/mpeg"]);
  assert.match(s.f.calls("/v1/speak").at(-1)!.body.toString(), /18\.50 dollars left/);
  const spoken = s.f.calls("/v1/speak").length;
  await b.get(`/api/sound/${id}/1`);
  assert.equal(s.f.calls("/v1/speak").length, spoken, "heard again without asking again");
  for (const bad of [`${id}/9`, `${id}/x`, "0/0"]) assert.equal((await b.get(`/api/sound/${bad}`)).status, 404, bad);
  assert.equal((await speak(sound, "text/html")).status, 415);
  assert.equal((await speak(Buffer.alloc(5_000_001))).status, 413);
  hears("");
  assert.equal((await speak(sound)).body.error, "no-words");
  hears("Lunch was 11.50", 90);
  assert.equal((await speak(sound)).body.error, "too-long");
  s.f.on("/v1/listen", { status: 503 });
  assert.deepEqual([(await speak(sound)).status, (await speak(sound)).body.error], [503, "voice-down"]);
});

test("receipts: read, shown for a yes, locked, and opened only by their owner", async (t) => {
  const s = await site(t), b = await signIn(s, "user_1"), pic = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3000, 7)]);
  await b.post("/api/setup", setup());
  s.f.on("/gemini", json({ candidates: [{ content: { parts: [{ text: '{"receipt":true,"amount":42,"fee":0,"to":"Corner Hardware","day":"2026-12-29","currency":"USD"}' }] } }] }));
  const read = await b.go("POST", "/api/receipt", pic, { "content-type": "image/png" });
  assert.deepEqual([read.status, read.body["amount"], read.body["to"]], [200, 4200, "Corner Hardware"]);
  assert.equal((await b.get("/api/me")).body.entries!.length, 0, "nothing is written before a yes");
  s.f.on("POST /box/2.0/folders", { status: 503 });
  const saved = await b.do("receipt", { file: read.body["file"], name: "Paint", amount: 4200, day: TODAY }), entry = saved.body.entries![0]!;
  assert.deepEqual([saved.status, entry.receipt], [200, true]);
  assert.deepEqual((saved.body.messages!.at(-1)!.data as { entries?: number[] }).entries, [entry.id], "the conversation shows what was written down");
  const open = async (who: Browser) => (await who.get(`/api/file/${entry.id}`)).raw;
  assert.ok(pic.equals(Buffer.from(await (await open(b)).arrayBuffer())), "it opens while Box is down");
  s.f.on("POST /box/2.0/folders", json({ id: "5" }, 201)).on("/upload/files/content", json({ entries: [{ id: "f1" }] }, 201));
  s.clock.now += HOUR / 10;
  await s.app.chores();
  const up = s.f.calls("/upload/files/content").at(-1)!;
  assert.ok(!up.body.includes(pic.subarray(8, 200)), "Box gets a locked file");
  const locked = up.body.subarray(up.body.indexOf("octet-stream\r\n\r\n") + 16, up.body.lastIndexOf("\r\n--"));
  s.f.on("GET /box/2.0/files/f1/content", { body: Buffer.from(locked) });
  const back = await open(b);
  assert.ok(pic.equals(Buffer.from(await back.arrayBuffer())), "it opens from Box");
  assert.match(back.headers.get("content-disposition")!, /^inline/);
  assert.equal(back.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await b.go("POST", "/api/receipt", Buffer.from("<svg onload=alert(1)>"), { "content-type": "image/png" })).status, 415, "the bytes decide, not the label");
  assert.equal((await b.do("receipt", { file: "00", name: "x", amount: 1, day: TODAY })).status, 404);
  assert.equal((await (await demo(s)).go("POST", "/api/receipt", pic, { "content-type": "image/png" })).status, 403, "visitors use the samples");
});

test("signing in: only the browser that started can finish, once, and in time", async (t) => {
  const s = await site(t), b = s.browser(), start = async (who: Browser) => new URL((await who.get("/login")).raw.headers.get("location")!).searchParams.get("state")!;
  s.f.on("/authenticate", signedIn("user_1"));
  const state = await start(b);
  assert.equal((await s.browser().get(`/callback?code=c&state=${state}`)).raw.headers.get("location"), "/?signin=again", "another browser");
  assert.equal((await b.get(`/callback?code=c&state=${state}`)).raw.headers.get("location"), "/?signin=again", "used up by the first try");
  const late = await start(b);
  s.clock.now += HOUR;
  assert.equal((await b.get(`/callback?code=c&state=${late}`)).raw.headers.get("location"), "/?signin=again");
  assert.equal((await b.get("/callback?error=access_denied")).raw.headers.get("location"), "/?signin=again");
  assert.equal(s.f.calls("/authenticate").length, 0);
  const me = await (await signIn(s, "user_1")).get("/api/me");
  assert.deepEqual([me.status, me.body.error, me.body["name"]], [409, "setup", "Ada"]);
  s.f.on("/authenticate", { status: 503 });
  const c = s.browser();
  assert.equal((await c.get(`/callback?code=c&state=${await start(c)}`)).raw.headers.get("location"), "/?signin=down");
});

test("signing in again finds the same purse, and setting up twice makes one", async (t) => {
  const s = await site(t), b = await signIn(s, "user_1");
  await Promise.all([b.post("/api/setup", setup()), b.post("/api/setup", setup())]);
  await b.do("add", { items: [{ name: "Tea", amount: 200 }] });
  assert.equal(s.app.db.prepare("SELECT count(*) AS n FROM users").get()!["n"], 1);
  const other = await (await signIn(s, "user_1")).get("/api/me");
  assert.deepEqual([other.body.entries!.map((e) => e.name), other.body.user!.demo, other.body.user!.email], [["Tea"], false, "user_1@b.test"]);
  assert.equal((await (await signIn(s, "user_2")).get("/api/me")).body.error, "setup");
});

test("a session: checked with WorkOS once an hour, kept in an outage, ended when WorkOS ended it", async (t) => {
  const s = await site(t), b = await signIn(s, "user_1");
  await b.post("/api/setup", setup());
  s.f.on("/authenticate", signedIn("user_1", "r2"));
  const asked = () => s.f.calls("/authenticate").length, before = asked();
  await b.get("/api/me");
  assert.equal(asked(), before);
  s.clock.now += 2 * HOUR;
  await Promise.all([b.get("/api/me"), b.get("/api/me"), b.get("/api/me")]);
  assert.equal(asked(), before + 1, "three tabs, one question");
  s.f.on("/authenticate", { status: 503 });
  s.clock.now += 2 * HOUR;
  assert.equal((await b.get("/api/me")).status, 200, "an outage signs nobody out");
  s.clock.now += DAY;
  assert.equal((await b.get("/api/me")).status, 401, "but not for ever");
  const c = await signIn(s, "user_1");
  s.clock.now += 2 * HOUR;
  s.f.on("/authenticate", json({ error: "invalid_grant" }, 400));
  assert.equal((await c.get("/api/me")).status, 401);
});

test("signing out ends it here and at WorkOS", async (t) => {
  const s = await site(t), b = await signIn(s, "user_1"), old = new Map(b.cookies), out = await b.post("/api/leave");
  assert.match(String(out.body["url"]), /logout\?session_id=session_user_1/);
  for (const [k, v] of old) b.cookies.set(k, v);
  assert.equal((await b.get("/api/me")).status, 401, "the old cookie is worth nothing");
});

test("delete everything: gone here, at Pinecone and at WorkOS, or finished later if one is down", async (t) => {
  const s = await site(t), b = await signIn(s, "user_1"), other = await demo(s);
  await b.post("/api/setup", setup());
  assert.equal((await b.post("/api/forget", { confirm: "delete" })).status, 400);
  s.f.on("DELETE /workos/user_management/users/user_1", { status: 503 });
  const r = await b.post("/api/forget", { confirm: "DELETE" });
  assert.deepEqual([r.status, r.body["memory"], r.body["signIn"]], [200, true, false]);
  assert.equal((await b.get("/api/me")).status, 401);
  assert.equal(s.app.db.prepare("SELECT count(*) AS n FROM accounts").get()!["n"], 0);
  s.f.on("DELETE /workos/user_management/users/user_1", { status: 200, body: "" });
  s.clock.now += HOUR;
  await s.app.chores();
  assert.equal(s.app.db.prepare("SELECT count(*) AS n FROM jobs WHERE kind LIKE 'forget%'").get()!["n"], 0);
  assert.equal((await other.get("/api/me")).status, 200, "nobody else is touched");
});

test("requests from another site are refused", async (t) => {
  const s = await site(t), b = await demo(s), go = (origin: string) => b.go("POST", "/api/do", { key: "x", what: "add", items: [{ name: "Tea", amount: 200 }] }, { origin });
  assert.equal((await go("https://evil.test")).status, 403);
  assert.equal((await go("null")).status, 403);
  assert.equal((await go(SITE)).status, 200);
});

test("my data can be downloaded, without anything internal", async (t) => {
  const s = await site(t), b = await demo(s), r = await b.get("/api/download"), text = await r.raw.text();
  assert.match(r.raw.headers.get("content-disposition")!, /attachment; filename="pursetalk-/);
  assert.ok(text.includes("Groceries") && !/file_key|"space"|refresh/.test(text));
});

test("a restart keeps the sign-in, the purse and the running wait", async (t) => {
  const s = await site(t), b = await demo(s);
  s.f.on("/gemini", reads([{ kind: "want", name: "Headphones", amount: 80 }]));
  const id = (await b.note("I want 80 for headphones")).body.asking!.id;
  await b.do("answer", { id, action: "wait" });
  s.app.close();
  const again = openApp({ data: s.data, web: "dist", config: s.f.config({ appUrl: SITE }), clock: s.clock.read, ipHeader: "x-test-ip", timers: false });
  t.after(() => again.close());
  const c = new Browser(again);
  for (const [k, v] of b.cookies) c.cookies.set(k, v);
  s.clock.now += 21_000;
  assert.equal((await c.get("/api/me")).body.waiting!.ready, true);
});

test("a copy is made each day, and the files are where they should be", async (t) => {
  const s = await site(t);
  await demo(s);
  await s.app.chores();
  await s.app.chores();
  const { Backups } = await import("../server/db/backup.ts"), list = () => new Backups(s.app.db, join(s.data, "backups")).list().length;
  assert.equal(list(), 1);
  s.clock.now += DAY;
  await s.app.chores();
  assert.ok(list() >= 1);
});

test("one address can't use up the listening of everybody", async (t) => {
  const s = await site(t), loud = await demo(s), quiet = await demo(s), sound = (b: typeof loud, n: number) => b.go("POST", `/api/voice?key=v${n}`, new Uint8Array(10), { "content-type": "audio/webm" });
  s.f.on("/v1/listen", json({ metadata: { duration: 2 }, results: { channels: [{ alternatives: [{ transcript: "" }] }] } }));
  for (let n = 0; n < 200; n++) assert.equal((await sound(loud, n)).body.error, "no-words");
  assert.equal((await sound(loud, 200)).body.error, "voice-down");
  assert.equal(s.f.calls("/v1/listen").length, 200);
  assert.equal((await sound(quiet, 0)).body.error, "no-words");
});
