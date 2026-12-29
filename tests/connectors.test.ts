import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { openBox } from "../server/connectors/box.ts";
import { hear, speak } from "../server/connectors/deepgram.ts";
import { gemini } from "../server/connectors/gemini.ts";
import { call, Down } from "../server/connectors/http.ts";
import { lock, unlock } from "../server/connectors/lock.ts";
import { openrouter } from "../server/connectors/openrouter.ts";
import { openMemory } from "../server/connectors/pinecone.ts";
import { Queue } from "../server/connectors/queue.ts";
import { openWorkos } from "../server/connectors/workos.ts";
import { openDb } from "../server/db/open.ts";
import { Clock } from "./db.ts";
import { fake, json } from "./fake.ts";

const down = (kind: string) => (e: unknown) => e instanceof Down && e.kind === kind;
const quick = { pause: 5 };

test("a call is tried again after a short outage, and only then", async (t) => {
  const f = await fake(t);
  f.on("/ok", { status: 503 }, json({ fine: true }));
  assert.deepEqual((await call("box", f.url + "/ok", {}, quick)).json(), { fine: true });
  assert.equal(f.calls("/ok").length, 2);
  f.on("/cut", { cut: true }, json({ fine: 1 }));
  assert.deepEqual((await call("box", f.url + "/cut", {}, quick)).json(), { fine: 1 });
  f.on("/busy", { status: 429 });
  await assert.rejects(call("gemini", f.url + "/busy", {}, quick), down("busy"));
  assert.equal(f.calls("/busy").length, 2);
  f.on("/wrong", { status: 400, body: '{"message":"no"}' });
  await assert.rejects(call("box", f.url + "/wrong", {}, quick), (e) => down("refused")(e) && (e as Down).status === 400 && (e as Down).body.includes("no"));
  assert.equal(f.calls("/wrong").length, 1, "a refusal is an answer, so it is not asked again");
});

test("a slow service is given up at its time limit, also when only the end is missing", async (t) => {
  const f = await fake(t);
  f.on("/slow", { wait: 5000 });
  const start = Date.now();
  await assert.rejects(call("gemini", f.url + "/slow", {}, { ...quick, limit: 120 }), down("slow"));
  assert.ok(Date.now() - start < 1000);
  assert.equal(f.calls("/slow").length, 1, "waiting a second time would only make it slower");
  f.on("/half", { hang: true });
  await assert.rejects(call("gemini", f.url + "/half", {}, { ...quick, limit: 120 }), down("slow"));
});

test("offline, not set up and too large are told apart from an answer", async (t) => {
  const f = await fake(t);
  await assert.rejects(call("box", "http://127.0.0.1:1/x", {}, quick), down("offline"));
  await assert.rejects(call("box", "/2.0/folders", {}, quick), down("off"));
  f.on("/large", { body: "x".repeat(2000) });
  await assert.rejects(call("box", f.url + "/large", {}, { ...quick, most: 1000 }), down("broken"));
  f.on("/text", { body: "<html>" });
  const r = await call("box", f.url + "/text", {}, quick);
  assert.throws(() => r.json(), down("broken"));
});

test("a fault never repeats what the person said", async (t) => {
  const f = await fake(t);
  f.on("/x", { status: 400, body: "purple zebra" });
  await assert.rejects(call("gemini", f.url + "/x?key=turquoise", { method: "POST", body: "orange giraffe" }, quick), (e) => e instanceof Down && !/zebra|giraffe|turquoise/.test(e.message + String(e.stack)));
});

test("Deepgram: speech becomes text, with the person's bill names as hints", async (t) => {
  const f = await fake(t);
  f.on("/v1/listen", json({ metadata: { duration: 7.2 }, results: { channels: [{ alternatives: [{ transcript: "Lunch was 11.50" }] }] } }));
  const sound = randomBytes(300);
  assert.deepEqual(await hear(f.config(), sound, "audio/webm;codecs=opus", ["Claude Pro", "Rent"]), { text: "Lunch was 11.50", seconds: 7.2 });
  const sent = f.calls("/v1/listen")[0]!;
  assert.ok(sent.body.equals(sound) && sent.type === "audio/webm;codecs=opus");
  assert.match(sent.path, /model=nova-3/);
  assert.match(sent.path, /keyterm=Claude Pro&keyterm=Rent/);
  f.on("/v1/listen", json({ results: {} }));
  await assert.rejects(hear(f.config(), sound, "audio/mp4", []), down("broken"));
});

test("Deepgram: a clip that was cut short is asked for again, once", async (t) => {
  const f = await fake(t), text = "You have thirty dollars left for today, and the money for rent is ready.";
  const whole = randomBytes(5 * 6000), cut = whole.subarray(0, 6000);
  f.on("/v1/speak", { body: cut, type: "audio/mpeg" }, { body: whole, type: "audio/mpeg" });
  assert.equal((await speak(f.config(), text)).length, whole.length);
  f.on("/v1/speak", { body: cut, type: "audio/mpeg" });
  await assert.rejects(speak(f.config(), text), down("broken"));
  assert.equal(f.calls("/v1/speak").length, 4);
  assert.deepEqual(JSON.parse(f.calls("/v1/speak")[0]!.body.toString()), { text });
});

test("Pinecone: saves, finds and empties one person's own space", async (t) => {
  const f = await fake(t), m = openMemory(f.config());
  f.on("/upsert", { status: 201, body: "" }).on("/search", json({ result: { hits: [{ _id: "r7", _score: 0.3, fields: {} }, { _id: "other", _score: 0.2 }, { _id: "r2", _score: 0.2, fields: {} }] } })).on("/vectors/delete", json({}));
  await m.save("space-a", 7, "Wanted a speaker");
  assert.deepEqual(await m.find("space-a", "headphones", 3), [7, 2]);
  await m.empty("space-a");
  assert.ok(f.seen.slice(0, 2).every((s) => s.path.startsWith("/pinecone/indexes/test-index/records/namespaces/space-a/")));
  assert.deepEqual(JSON.parse(f.seen[2]!.body.toString()), { deleteAll: true, namespace: "space-a" });
  f.on("/vectors/delete", json({ message: "Namespace not found" }, 404));
  await m.empty("space-b");
  await assert.rejects(m.empty(""), /space/);
  await assert.rejects(m.save("../x", 1, "a"), /space/);
});

test("Box: files go in the person's folder, and a repeated upload is the same file", async (t) => {
  const f = await fake(t), box = openBox(f.config()), data = randomBytes(500);
  f.on("POST /box/2.0/folders", json({ id: "100" }, 201), json({ id: "200" }, 201)).on("/upload/files/content", json({ entries: [{ id: "f1" }] }, 201)).on("GET /box/2.0/files/f1/content", { body: data, type: "application/octet-stream" });
  assert.equal(await box.save("space-a", "abc.locked", data), "f1");
  assert.ok(f.calls("/upload/files/content")[0]!.body.includes(data));
  assert.match(f.calls("/upload/files/content")[0]!.body.toString("latin1"), /"parent":\{"id":"200"\}[\s\S]*name="file"/, "the description comes before the file");
  assert.ok(data.equals(await box.read("f1")));
  f.on("/upload/files/content", json({ context_info: { conflicts: { id: "f1" } } }, 409));
  assert.equal(await box.save("space-a", "abc.locked", data), "f1");
  assert.equal(f.calls("/box/2.0/folders").length, 2, "folders are looked up once");
  const again = openBox(f.config());
  f.on("POST /box/2.0/folders", json({ context_info: { conflicts: [{ id: "100" }] } }, 409), json({ context_info: { conflicts: [{ id: "200" }] } }, 409));
  assert.equal(await again.save("space-a", "abc.locked", data), "f1");
  await assert.rejects(box.read("../users"), /file/);
});

test("files are locked before they leave, and only the right key and place open them", () => {
  const key = randomBytes(32), data = Buffer.from("Transfer receipt 42.00"), locked = lock(key, "receipt-1", data);
  assert.ok(data.equals(unlock(key, "receipt-1", locked)));
  assert.ok(!locked.includes("receipt") && !locked.includes("42.00"));
  assert.ok(!locked.equals(lock(key, "receipt-1", data)), "the same file never looks the same twice");
  assert.throws(() => unlock(randomBytes(32), "receipt-1", locked));
  assert.throws(() => unlock(key, "receipt-2", locked), "a file can't be passed off as another one");
  const changed = Buffer.from(locked);
  changed[changed.length - 1]! ^= 1;
  assert.throws(() => unlock(key, "receipt-1", changed));
  assert.throws(() => unlock(key, "receipt-1", locked.subarray(0, 10)));
});

test("WorkOS: the sign-in address, the exchange, a refresh, sign-out and deletion", async (t) => {
  const f = await fake(t), w = openWorkos(f.config({ appUrl: "https://app.test" }));
  const { url, state, verifier } = w.start(), q = new URL(url).searchParams;
  assert.equal(q.get("redirect_uri"), "https://app.test/callback");
  assert.equal(q.get("code_challenge_method"), "S256");
  assert.equal(q.get("state"), state);
  assert.ok(!url.includes(verifier) && verifier.length >= 43 && w.start().state !== state);
  const token = (sid: string) => `h.${Buffer.from(JSON.stringify({ sid })).toString("base64url")}.s`;
  const signedIn = { user: { id: "user_1", email: "a@b.test", first_name: "Dana", last_name: null }, access_token: token("session_9"), refresh_token: "r1" };
  f.on("/authenticate", json(signedIn), json({ ...signedIn, refresh_token: "r2" }), json({ error: "invalid_grant" }, 400));
  assert.deepEqual(await w.finish("code-1", verifier), { id: "user_1", email: "a@b.test", name: "Dana", session: "session_9", refresh: "r1" });
  assert.deepEqual(JSON.parse(f.seen[0]!.body.toString()), { client_id: "client_test", grant_type: "authorization_code", code: "code-1", code_verifier: verifier });
  assert.equal((await w.refresh("r1"))?.refresh, "r2");
  assert.equal(await w.refresh("r2"), null, "ended at WorkOS means ended here");
  f.on("/authenticate", { status: 503 });
  await assert.rejects(w.refresh("r2"), down("busy"), "an outage is not a sign-out");
  assert.match(w.end("session_9"), /sessions\/logout\?session_id=session_9/);
  f.on("DELETE /workos/user_management/users/user_1", { status: 200, body: "" }, { status: 404 });
  await w.remove("user_1");
  await w.remove("user_1");
});

test("Gemini and OpenRouter take the same question and give back the same kind of answer", async (t) => {
  const f = await fake(t), ask = { system: "Read it.", text: "Lunch 11.50", image: { type: "image/png", data: Buffer.from("pic") } };
  f.on("/gemini", json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "hidden", thought: true }, { text: '{"a":' }, { text: "1}" }] } }] }));
  assert.equal(await gemini(f.config(), "gemini-3.5-flash-lite")(ask), '{"a":1}');
  assert.equal(f.seen[0]!.path, "/gemini/v1beta/models/gemini-3.5-flash-lite:generateContent");
  const g = JSON.parse(f.seen[0]!.body.toString()) as { generationConfig: { thinkingConfig: unknown }; contents: { parts: unknown[] }[] };
  assert.deepEqual(g.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
  assert.deepEqual(g.contents[0]!.parts[1], { inlineData: { mimeType: "image/png", data: "cGlj" } });
  f.on("/openrouter", json({ choices: [{ message: { content: 'Sure: {"a":1}' } }] }));
  assert.equal(await openrouter(f.config(), "nvidia/nemotron-3.5-super-vl:free")(ask), 'Sure: {"a":1}');
  const o = JSON.parse(f.seen[1]!.body.toString()) as { reasoning: unknown; messages: { content: unknown }[] };
  assert.deepEqual(o.reasoning, { enabled: false });
  assert.deepEqual((o.messages[1]!.content as unknown[])[1], { type: "image_url", image_url: { url: "data:image/png;base64,cGlj" } });
  f.on("/gemini", json({ candidates: [{ finishReason: "SAFETY" }] }));
  await assert.rejects(gemini(f.config(), "m")(ask), down("broken"));
  f.on("/openrouter", json({ error: { code: 429 } }));
  await assert.rejects(openrouter(f.config(), "m")(ask), down("broken"));
});

test("the queue keeps a job until it works, across an outage and a restart", async () => {
  const db = openDb(":memory:"), clock = new Clock(), seen: string[] = [];
  let up = false;
  const work = { save: (d: unknown) => (up ? Promise.resolve(void seen.push(JSON.stringify(d))) : Promise.reject(new Down("box", "offline"))) };
  const q = new Queue(db, work, clock.read);
  q.add("save", { n: 1 }, null);
  await q.run();
  assert.equal(q.waiting(), 1);
  up = true;
  await q.run();
  assert.equal(seen.length, 0, "it waits before trying again");
  clock.now += 60_000;
  await Promise.all([new Queue(db, work, clock.read).run(), q.run()]);
  assert.equal(q.waiting(), 0);
  assert.deepEqual([...new Set(seen)], ['{"n":1}']);
});

test("the queue: one broken job doesn't hold up the others, and waits longer each time", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const db = openDb(":memory:"), clock = new Clock(), done: unknown[] = [];
  let tries = 0;
  const q = new Queue(db, { bad: () => Promise.reject(new Error(`no ${++tries}`)), good: (d) => Promise.resolve(void done.push(d)) }, clock.read);
  q.add("bad", 1, null);
  q.add("good", 2, null);
  await q.run();
  assert.deepEqual(done, [2]);
  for (let minutes = 0; minutes < 24 * 60; minutes++) {
    clock.now += 60_000;
    await q.run();
  }
  assert.ok(tries >= 24 && tries < 60, `tried ${tries} times in a day`);
  assert.equal(q.waiting(), 1, "it is never thrown away in silence");
});
