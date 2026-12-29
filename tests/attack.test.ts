import assert from "node:assert/strict";
import test from "node:test";
import { demo, reads, setup, signIn, site, TODAY } from "./browser.ts";
import { json } from "./fake.ts";

// As somebody who wants to break it

test("attack: no endless speech, actions or sample readings", async (t) => {
  const s = await site(t), b = await demo(s);
  let refused = 0, id = 0;
  for (let n = 0; n < 320; n++) {
    s.clock.now += 1000;
    const r = await b.do("check", { name: `Thing ${n}`, amount: 100 + n });
    if (r.status === 429) refused++;
    else id = r.body.messages!.at(-1)!.id;
  }
  assert.ok(refused >= 20 && refused < 60, `${refused} refused`);
  assert.equal((await b.get(`/api/sound/${id}/0`)).status, 200);
  assert.equal((await b.get("/api/me")).status, 200, "looking still works");
  const many = await Promise.all([demo(s), demo(s)]), before = s.f.calls("/v1/speak").length;
  let last = 200;
  for (let n = 0; n < 500; n++) {
    s.clock.now += 1000;
    const c = many[n % 2]!, r = await c.do("check", { name: `Other ${n}`, amount: 100 + n }), m = r.body.messages!.at(-1)!;
    for (const [line] of m.data.lines.entries()) last = (await c.go("GET", `/api/sound/${m.id}/${line}`, undefined, { "x-test-ip": "7.7.7.7" })).status;
  }
  const spoken = s.f.calls("/v1/speak").length - before;
  assert.deepEqual([last, spoken], [503, 400], "speech rests, the text stays");
  s.f.on("/gemini", json({ candidates: [{ content: { parts: [{ text: '{"receipt":false}' }] } }] }));
  const d = await demo(s), codes = new Set<number>();
  for (let n = 0; n < 200; n++) {
    s.clock.now += 6000;
    codes.add((await d.post("/api/receipt", { sample: 0 })).status);
  }
  assert.ok(codes.has(429), [...codes].join());
});

test("attack: a purse deleted while its message is being read gets nothing written", async (t) => {
  const s = await site(t), b = await demo(s);
  let go = () => undefined as void;
  const reading = new Promise<void>((seen) => {
    s.f.on("/gemini", async () => {
      seen();
      await new Promise<void>((r) => (go = r));
      return reads([{ amount: 11.5 }]);
    });
  });
  const said = b.note("Lunch was 11.50");
  await reading;
  assert.equal((await b.post("/api/forget", { confirm: "DELETE" })).status, 200);
  go();
  assert.equal((await said).status, 404);
  for (const table of ["users", "entries", "messages", "sessions"]) assert.equal(s.app.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!["n"], 0, table);
});

test("attack: a PDF is only downloaded, never opened inside our page", async (t) => {
  const s = await site(t), b = await signIn(s, "user_1");
  await b.post("/api/setup", setup());
  s.f.on("/gemini", json({ candidates: [{ content: { parts: [{ text: '{"receipt":true,"amount":42,"fee":0,"to":"Shop","day":"2026-12-29","currency":"USD"}' }] } }] }));
  const read = await b.go("POST", "/api/receipt", Buffer.from(`%PDF-1.7 ${"x".repeat(500)}`), { "content-type": "application/pdf" });
  const id = (await b.do("receipt", { file: read.body["file"], name: "Paint", amount: 4200, day: TODAY })).body.entries![0]!.id, f = (await b.get(`/api/file/${id}`)).raw;
  assert.match(f.headers.get("content-disposition")!, /^attachment/);
  assert.match(f.headers.get("content-security-policy")!, /default-src 'none'/, "a file gets no rights at all");
  const other = await signIn(s, "user_2");
  await other.post("/api/setup", setup());
  assert.equal((await other.do("receipt", { file: read.body["file"], name: "Mine now", amount: 1, day: TODAY })).status, 404, "another person's picture");
  for (const who of [other, await demo(s)]) assert.equal((await who.get(`/api/file/${id}`)).status, 404, "another person's receipt");
});

test("attack: strange bodies and addresses get a plain no, never a fault", async (t) => {
  const s = await site(t), b = await demo(s), long = "x".repeat(70_000);
  const tries: [string, unknown, number][] = [
    ["/api/note", { key: "a", text: 5 }, 400], ["/api/note", { key: "a", text: "x".repeat(1001) }, 400], ["/api/note", { key: "../a", text: "Tea" }, 400], ["/api/note", [], 400], ["/api/note", { key: "a", text: long }, 413],
    ["/api/do", { key: "a", what: "constructor" }, 400], ["/api/do", { key: "a", what: "__proto__" }, 400], ["/api/do", { key: "a", what: "add", items: [null] }, 400], ["/api/do", { key: "a", what: "answer", id: 1, action: "steal" }, 400],
    ["/api/do", { key: "a", what: "settings", zone: "Mars/Base" }, 400], ["/api/do", { key: "a", what: "bill.add", name: { a: 1 }, amount: "5", nextDue: 7, kind: "x" }, 400], ["/api/do", { key: "a", what: "add", items: Array.from({ length: 1000 }, () => ({ name: "x", amount: 1 })) }, 400],
    ["/api/try", {}, 400], ["/api/try", { ...setup(), balance: "all" }, 400], ["/api/try", { ...setup(), bills: "x" }, 400], ["/api/try", { ...setup(), bills: [null] }, 400], ["/api/try", { ...setup(), currency: "ZZZ" }, 400], ["/api/receipt", { sample: "../../app.ts" }, 404], ["/api/receipt", { sample: 99 }, 404],
  ];
  for (const [path, body, status] of tries) assert.deepEqual([path, JSON.stringify(body).slice(0, 80), (await b.post(path, body)).status], [path, JSON.stringify(body).slice(0, 80), status]);
  assert.equal((await b.get("/api/nothing")).status, 404);
  assert.equal((await b.get("/..%2fpackage.json")).status, 404);
  const stranger = s.browser();
  for (const path of ["/api/me", "/api/entries", "/api/download", "/api/file/1", "/api/sound/1/0"]) assert.equal((await stranger.get(path)).status, 401, path);
  for (const path of ["/api/do", "/api/note", "/api/voice?key=a", "/api/receipt", "/api/setup", "/api/forget"]) assert.equal((await stranger.post(path, {})).status, 401, path);
});
