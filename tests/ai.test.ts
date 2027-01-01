import assert from "node:assert/strict";
import test from "node:test";
import { AiBusy, Chain, type Provider } from "../server/ai/chain.ts";
import { Meter } from "../server/ai/meter.ts";
import { check, Nonsense, prompt, type Reading } from "../server/ai/note.ts";
import { hide, numbersIn } from "../server/ai/numbers.ts";
import { checkReceipt } from "../server/ai/receipt.ts";
import { aloud, decisionLines } from "../server/ai/say.ts";
import { Talk } from "../server/ai/talk.ts";
import { Down } from "../server/connectors/http.ts";
import { openDb } from "../server/db/open.ts";
import { parse } from "../shared/money.ts";
import { Clock, HOUR, key, newPurse, samplePurse } from "./db.ts";
import { grade, known, TODAY } from "./grade.ts";
import { NOTES, type Note } from "./notes.ts";

const item = (o: object) => ({ kind: "spent", name: "Lunch", amount: 1, times: 1, day: TODAY, cash: false, category: "Food", match: "", ...o });
const reply = (items: object[], question = "none") => JSON.stringify({ items: items.map(item), question, past: 0 });
/** The reply a perfect AI would give. */
const perfect = (n: Note) => reply(n.items.map(([kind, amount, more = {}]) => ({ kind, amount, name: more.name ? more.name.source : "Something", day: more.day ?? TODAY, cash: more.cash ?? false, match: more.match ?? "" })), n.question ?? "none");
const minor = (n: number, currency = "USD") => parse(String(n), currency);
const got = (r: Reading) => r.items.map((i) => [i.kind, i.amount]);

test("numbers as people say and type them", () => {
  const cases: [string, number[][]][] = [
    ["11.50", [[11.5]]], ["$1,912.00", [[1912]]], ["10k and 1.5k", [[10000], [1500]]], ["350 thousand", [[350000]]], ["2 million", [[2000000]]], ["eleven fifty", [[11.5, 1150]]],
    ["one hundred and twenty", [[120]]], ["a hundred", [[100]]], ["two thousand six hundred", [[2600]]], ["twenty-five", [[25]]], ["four thousand five hundred and six", [[4506]]], ["twelve hundred", [[1200]]],
    ["6 dollars and 50 cents", [[6.5]]], ["11,50", [[11.5]]], ["1,00,000", [[100000]]], ["₦4,500", [[4500]]], ["1.234.567", [[]]], ["10.000", [[]]], ["three", [[3]]], ["none of these", []], ["someone at the station", []],
    ["5 pm, 5:30, 10%, the 20th, Dec 26, 3 days ago, 2 weeks", []], ["bread 3, milk 2", [[3], [2]]], ["fifty", [[50]]], ["nineteen ninety nine", [[19.99, 1999]]], ["0.99", [[0.99]]], ["-5", [[5]]],
  ];
  for (const [text, want] of cases) assert.deepEqual(numbersIn(text).map((n) => n.values), want, text);
});

test("long numbers never reach an AI", () => {
  for (const t of ["account 0123456789", "card 1234 5678 9012 3456", "card 1234-5678-9012-3456", "call +234 803 123 4567", "IBAN GB29NWBK60161331926819"]) assert.doesNotMatch(hide(t), /\d{4}/, t);
  for (const t of ["I spent 1,250,000 on a car", "paid 45000 and 3000", "Dec 26, 2026"]) assert.equal(hide(t), t);
});

test(`${NOTES.length} graded notes: a right answer passes the checks whole`, () => {
  assert.ok(NOTES.length >= 60);
  for (const n of NOTES) {
    const r = check(n.said, perfect(n), known(n));
    if (n.asks) {
      assert.ok(r.unclear.length && !r.items.length, `${n.said}: has to ask`);
      continue;
    }
    assert.deepEqual(r.unclear.map((u) => `${u.why} ${u.text}`), n.leaves ? [`unused ${n.leaves}`] : [], n.said);
    assert.deepEqual(got(r), n.items.map(([kind, amount]) => [kind, amount === null ? null : minor(amount, n.currency)]), n.said);
    n.items.forEach(([, , more], i) => assert.equal(r.items[i]!.day, more?.day ?? TODAY, n.said));
  }
});

test("the grader: right answers pass, a wrong kind, amount or day is harm, silence is not", () => {
  for (const n of NOTES) assert.deepEqual([n.said, grade(n, check(n.said, perfect(n), known(n))).mark], [n.said, "right"]);
  const lunch = NOTES[0]!, mark = (o: object) => grade(lunch, check("Lunch was 11.50 or 12", reply([{ amount: 11.5, ...o }]), known())).mark;
  assert.deepEqual([mark({}), mark({ kind: "income" }), mark({ amount: 12 }), grade(lunch, check(lunch.said, reply([]), known())).mark], ["right", "wrong", "wrong", "asked"]);
  const rent = NOTES.find((n) => n.said.startsWith("I paid the rent"))!;
  assert.equal(grade(rent, check("I paid the rent and the gym, 900", reply([{ kind: "bill_paid", amount: 900, match: "Gym" }]), known())).mark, "wrong", "the wrong bill");
});

test("graded notes: no made-up amount ever gets through", () => {
  let tried = 0;
  for (const n of NOTES) {
    const said = numbersIn(n.said).flatMap((x) => x.values);
    for (const lie of [7777, 0.37, -5, 1e12, ...said.map((x) => x * 10), ...said.map((x) => x + 1), ...said.map((x) => x / 10), ...said.map((x) => x - 1)]) {
      if (said.includes(lie) || n.items.some(([, a]) => a === lie)) continue;
      const kinds = n.items.length ? n.items.map(([k]) => k) : ["spent"];
      const r = check(n.said, reply(kinds.map((kind) => ({ kind, amount: lie, match: "Rent" }))), known(n));
      assert.deepEqual(r.items.filter((i) => i.amount !== null), [], `${n.said}: ${lie}`);
      tried++;
    }
  }
  assert.ok(tried > 500, `tried ${tried} lies`);
});

test("sums are done by the code, and only when the words allow them", () => {
  const one = (said: string, o: object) => got(check(said, reply([o]), known()));
  assert.deepEqual(one("12 each way, there and back", { amount: 12, times: 2 }), [["spent", 2400]]);
  assert.deepEqual(one("12 each way, there and back", { amount: 24 }), [["spent", 2400]], "the AI did the sum, the code did it again");
  assert.deepEqual(one("3 coffees at 4 each", { amount: 4, times: 3 }), [["spent", 1200]]);
  assert.deepEqual(one("coffee was 4", { amount: 4, times: 3 }), []);
  assert.deepEqual(one("coffee was 4", { amount: 4, times: 2.5 }), []);
  assert.deepEqual(one("two coffees for 9", { amount: 9 }), [["spent", 900]]);
});

test("what was said and not used is asked about, not dropped", () => {
  const unused = (said: string, items: object[]) => check(said, reply(items), known()).unclear.filter((u) => u.why === "unused").map((u) => u.text);
  assert.deepEqual(unused("bread 3, milk 2 and $40 for fuel", [{ amount: 3 }, { amount: 2 }]), ["$40"]);
  assert.deepEqual(unused("I spent 10, no sorry, 8", [{ amount: 8 }]), []);
  assert.deepEqual(unused("I bought 2 loaves for 5", [{ amount: 5 }]), []);
  assert.deepEqual(unused("I almost paid 90 but I didn't", []), []);
});

test("one amount can't be written down twice", () => {
  const r = check("Lunch was 12", reply([{ amount: 12 }, { amount: 12, name: "Dinner" }]), known());
  assert.equal(r.items.length, 1);
  assert.equal(check("Tea 5 and cake 5", reply([{ amount: 5 }, { amount: 5, name: "Cake" }]), known()).items.length, 2);
});

test("days: only when a day was said, never in the future, and never too old", () => {
  const day = (said: string, d: string) => check(said, reply([{ amount: 5, day: d }]), known());
  assert.equal(day("Lunch was 5", "2026-12-20").items[0]!.day, TODAY, "no day was said");
  assert.equal(day("Lunch was 5 yesterday", "2026-12-28").items[0]!.day, "2026-12-28");
  assert.equal(day("Lunch was 5 on Monday", "2026-12-23").items[0]!.day, "2026-12-28", "the AI counted wrong, Monday was the 28th");
  assert.equal(day("Lunch is 5 tomorrow", "2026-12-30").unclear[0]!.why, "future");
  assert.equal(day("Lunch was 5 last year", "2025-01-01").unclear[0]!.why, "old");
  const bill = check("My rent is 900 a month", reply([{ kind: "bill_new", amount: 900, name: "Rent", day: "2027-01-01" }]), known());
  assert.deepEqual([bill.items.length, bill.unclear[0]!.why], [0, "no-date"], "a due date nobody said");
  assert.equal(day("Lunch was 5 yesterday", "soon").items[0]!.day, "2026-12-28");
});

test("bills are matched by name, and a guess is marked as one", () => {
  const m = (said: string, match: string) => check(said, reply([{ kind: "bill_paid", amount: 20, match }]), known()).items[0];
  assert.deepEqual([m("Paid Claude Pro 20", "Claude Pro")?.ref, m("Paid Claude Pro 20", "Claude Pro")?.sure], [5, true]);
  assert.deepEqual([m("Paid Cloud Pro 20", "Claude Pro")?.ref, m("Paid Cloud Pro 20", "Claude Pro")?.sure], [5, false]);
  assert.deepEqual([m("Paid water 20", "Water")?.kind, m("Paid water 20", "Water")?.ref], ["spent", null], "no such bill, but the money was spent");
  assert.equal(check("I can't keep up with water", reply([{ kind: "worry", amount: null, match: "Water", name: "Water" }]), known()).unclear[0]!.why, "no-bill");
});

test("another currency is asked about", () => {
  assert.equal(check("Lunch was 20 euros", reply([{ amount: 20 }]), known()).unclear[0]!.why, "currency");
  assert.equal(check("Lunch was €20", reply([{ amount: 20 }]), known()).unclear[0]!.why, "currency");
  assert.equal(check("Lunch was $20", reply([{ amount: 20 }]), known()).items.length, 1);
  assert.equal(check("Lunch was 980.50 yen", reply([{ amount: 980.5 }]), known({ currency: "JPY" })).items.length, 0, "yen has no cents");
});

test("nonsense from an AI is a fault, so the next one is asked", () => {
  for (const bad of ["", "no", "[]", '{"items":5}', '{"items":[{"kind":"fly"}],"question":"none"}', '{"items":[]}', '{"items":[],"question":"spend it all"}']) assert.throws(() => check("Lunch 5", bad, known()), /AI/, bad);
  assert.equal(check("Lunch 5", 'Sure! ```json\n' + reply([{ amount: 5 }]) + "\n```", known()).items.length, 1);
  assert.equal(check("Lunch 5", reply([{ amount: 5 }]) + reply([{ amount: 5 }]), known()).items.length, 1, "one of them repeats its answer");
  assert.equal(check("Lunch 5", reply([{ amount: 5, name: "x".repeat(300), category: "Weapons" }]), known()).items[0]!.name.length, 40);
  assert.equal(check("Lunch 5", reply([{ amount: 5, category: "Weapons" }]), known()).items[0]!.category, "Other");
});

test("the prompt holds names but no balances", () => {
  const p = prompt({ ...known(), past: [{ id: 9, text: "Wanted a speaker" }] });
  assert.match(p, /Claude Pro/);
  assert.match(p, /Tuesday 2026-12-29/);
  assert.match(p, /1\. Wanted a speaker/);
});

const busy = () => Promise.reject(new Down("gemini", "busy", 503));
const provider = (name: string, answer: () => Promise<string>, more: Partial<Provider> = {}): Provider => ({ name, brain: answer, google: true, counter: name, perDay: 100, perMinute: 100, zone: "UTC", ...more });
function chain(list: Provider[], db = openDb(":memory:"), clock = new Clock()) {
  return { clock, db, chain: new Chain(list, new Meter(db, clock.read), clock.read, 1) };
}
const Q = { system: "s", text: "t" };
const plain = (s: string) => s;

test("the chain: a busy, slow or confused AI hands over to the next", async () => {
  for (const wrong of [busy, () => Promise.reject(new Down("gemini", "slow")), () => Promise.resolve("nonsense")]) {
    const { chain: c } = chain([provider("a", wrong), provider("b", () => Promise.resolve("yes"))]);
    assert.deepEqual(await c.ask(Q, false, (s) => {
      if (s !== "yes") throw new Nonsense("test");
      return s;
    }), { value: "yes", by: "b" });
  }
  const { chain: none } = chain([provider("a", busy), provider("b", busy)]);
  await assert.rejects(none.ask(Q, false, plain), AiBusy);
});

test("the chain: a short 503 is tried once more on the same AI", async () => {
  let n = 0;
  const { chain: c } = chain([provider("a", () => (n++ ? Promise.resolve("yes") : busy())), provider("b", () => Promise.resolve("b"))]);
  assert.equal((await c.ask(Q, false, plain)).by, "a");
});

test("the chain: visitors Google's free plan can't serve never reach Google", async () => {
  let google = 0;
  const { chain: c } = chain([provider("g", () => Promise.resolve(String(google++))), provider("open", () => Promise.resolve("yes"), { google: false })]);
  assert.equal((await c.ask(Q, true, plain)).by, "open");
  assert.equal(google, 0);
  const { chain: only } = chain([provider("g", () => Promise.resolve(String(google++)))]);
  await assert.rejects(only.ask(Q, true, plain), AiBusy);
  assert.equal(google, 0);
});

test("the chain: daily and per-minute limits are kept, also across a restart", async () => {
  const { chain: c, db, clock } = chain([provider("a", () => Promise.resolve("a"), { perDay: 3, perMinute: 2 }), provider("b", () => Promise.resolve("b"))]);
  const by = async (it = c) => (await it.ask(Q, false, plain)).by;
  assert.deepEqual([await by(), await by(), await by()], ["a", "a", "b"], "two a minute");
  clock.now += 61_000;
  assert.deepEqual([await by(), await by()], ["a", "b"], "three a day");
  clock.now += 61_000;
  assert.equal(await by(chain([provider("a", () => Promise.resolve("a"), { perDay: 3 }), provider("b", () => Promise.resolve("b"))], db, clock).chain), "b");
  clock.now += 24 * 3_600_000;
  assert.equal(await by(), "a");
});

test("the chain: 30 questions at once stay inside the limit", async () => {
  let calls = 0;
  const { chain: c } = chain([provider("a", () => Promise.resolve(String(++calls)), { perDay: 12 }), provider("b", () => Promise.resolve("b"))]);
  const by = (await Promise.all(Array.from({ length: 30 }, () => c.ask(Q, false, plain)))).map((r) => r.by);
  assert.equal(by.filter((x) => x === "a").length, 12);
  assert.equal(calls, 12);
});

test("the chain: a slow AI doesn't keep a person waiting, and few-a-day AIs are saved", async () => {
  const later = (ms: number, say: string | Error) => () => new Promise<string>((ok, no) => setTimeout(() => (say instanceof Error ? no(say) : ok(say)), ms));
  const run = async (...list: Provider[]) => {
    const { db, clock } = chain([]), start = Date.now(), r = await new Chain(list, new Meter(db, clock.read), clock.read, 1, 40).ask(Q, false, plain).catch((e: unknown) => ({ by: String(e) }));
    return { by: r.by, ms: Date.now() - start };
  };
  const fast = await run(provider("a", later(400, "a")), provider("b", later(5, "b"), { perDay: 450 }));
  assert.ok(fast.by === "b" && fast.ms < 300, `${fast.by} after ${fast.ms} ms`);
  assert.equal((await run(provider("a", later(80, "a")), provider("b", later(400, "b"), { perDay: 450 }))).by, "a", "the first may still win");
  let calls = 0;
  assert.equal((await run(provider("a", later(60, "a")), provider("few", () => Promise.resolve(String(++calls)), { perDay: 45 }))).by, "a");
  assert.equal(calls, 0, "45 a day are only for when the others failed or take very long");
  const long = await run(provider("a", later(500, "a")), provider("b", later(500, "b"), { perDay: 450 }), provider("few", later(5, "few"), { perDay: 45 }));
  assert.ok(long.by === "few" && long.ms >= 78 && long.ms < 300, `${long.by} after ${long.ms} ms`);
  assert.equal((await run(provider("a", later(80, new Down("gemini", "slow"))), provider("b", later(10, new Down("gemini", "slow")), { perDay: 450 }), provider("few", later(5, "few"), { perDay: 45 }))).by, "few");
  assert.match((await run(provider("a", later(80, new Down("gemini", "slow"))), provider("b", later(5, new Down("gemini", "slow")), { perDay: 450 }))).by, /busy or used up/);
});

test("what the real AIs got wrong on Dec 29 is settled by the code", () => {
  const read = (said: string, ...items: object[]) => check(said, reply(items), known()), one = (said: string, o: object) => {
    const r = read(said, o), i = r.items[0];
    return i ? [i.kind, i.amount, i.ref] : r.unclear.map((u) => u.why);
  };
  // A trip is money for later. Without a word about later, the money is gone.
  assert.deepEqual(one("Bus to town, 2.75 both ways", { kind: "trip", amount: 2.75, times: 2 }), ["spent", 550, null]);
  assert.deepEqual(one("Tomorrow I'm going to the pharmacy with 35", { kind: "trip", amount: 35 }), ["trip", 3500, null]);
  assert.deepEqual(one("Set aside 150 for groceries", { kind: "trip", amount: 150 }), ["trip", 15000, null]);
  assert.deepEqual(one("I need 40 for the hardware shop", { kind: "trip", amount: 40 }), ["trip", 4000, null]);
  // One purchase at a place the person has a budget for belongs to that budget.
  assert.deepEqual(one("At the market I got rice for 32", { name: "Rice", amount: 32 }), ["spent", 3200, 1]);
  assert.deepEqual(one("On Saturday I got rice for 32", { name: "Rice", amount: 32 }), ["spent", 3200, null], "a weekday is no budget");
  assert.deepEqual(read("I spent 32 at the market and 10 on lunch", { amount: 32, name: "Market" }, { amount: 10 }).items.map((i) => i.ref), [null, null], "with two things it isn't clear which");
  // Regular pay moves the whole plan to the next payday, so it must not end up as ordinary income.
  assert.deepEqual(one("Got paid today, two thousand six hundred dollars", { kind: "income", amount: 2600 }), ["pay", 260000, null]);
  assert.deepEqual(one("Got paid 200 for a side job today", { kind: "income", amount: 200 }), ["income", 20000, null]);
  assert.deepEqual(one("My brother paid me back 50 today", { kind: "income", amount: 50 }), ["income", 5000, null]);
  // A wish is about something not bought yet.
  assert.deepEqual(one("Transport was 12 each way, there and back", { kind: "want", amount: 12, times: 2 }), ["spent", 2400, null]);
  assert.deepEqual(one("I want the jacket that was 80", { kind: "want", amount: 80 }), ["want", 8000, null]);
  assert.deepEqual(one("Can I get 200 for a coat? Mine cost too little", { kind: "want", amount: 200 }), ["want", 20000, null]);
  // "2 loaves for 5" is 5 in all.
  assert.deepEqual(one("I bought 2 loaves for 5", { amount: 5, times: 2 }), ["spent", 500, null]);
  assert.deepEqual(one("I bought 2 loaves for 5 each", { amount: 5, times: 2 }), ["spent", 1000, null]);
});

test("receipts: only a clear amount is offered, and always for a yes", () => {
  const r = (o: object) => checkReceipt(JSON.stringify({ receipt: true, amount: 42, fee: 0, to: "Corner Hardware", day: "2026-12-29", currency: "USD", ...o }), "USD", TODAY);
  assert.deepEqual(r({}), { amount: 4200, fee: 0, to: "Corner Hardware", day: TODAY, otherCurrency: null });
  assert.equal(r({ amount: 42.005 }).amount, null);
  assert.equal(r({ amount: -1 }).amount, null);
  assert.equal(r({ amount: "42" }).amount, null);
  assert.equal(r({ day: "2027-05-01" }).day, TODAY);
  assert.equal(r({ currency: "EUR" }).otherCurrency, "EUR");
  assert.equal(r({ to: "x".repeat(99) }).to.length, 40);
  assert.throws(() => r({ receipt: false }), /not-a-receipt/);
  assert.throws(() => checkReceipt("hello", "USD", TODAY), /AI/);
});

// Talking: what one note does to a purse, with a stand-in for the AI

function talker(answers: (string | Error)[], find: () => Promise<number[]> = () => Promise.resolve([])) {
  const it = samplePurse({ name: "Dana" }), asked: string[] = [], brain = (q: { system: string; text: string }) => {
    asked.push(q.system + q.text);
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
  };
  const c = new Chain([{ name: "a", brain, google: false, counter: "a", perDay: 100, perMinute: 100, zone: "UTC" }], new Meter(it.db, it.clock.read), it.clock.read, 1);
  const talk = new Talk({ chain: c, find });
  return { ...it, asked, talk, say: (said: string, k = key()) => talk.hear(it.purse, k, said) };
}

test("talking: a note is written down and answered with sums from the plan", async () => {
  const t = talker([reply([{ amount: 11.5 }, { amount: 4, name: "Bus", category: "Transport", cash: true }])]);
  const a = await t.say("Lunch was 11.50 and the bus was 4 cash");
  assert.deepEqual(a.data.lines, ["Written down.", "You have $14.50 left today."]);
  assert.equal(a.data.entries?.length, 2);
  assert.equal(t.purse.plan().spentToday, 1550);
  assert.deepEqual(t.purse.messages().map((m) => m.who), ["me", "app"]);
  assert.equal(t.purse.history()[0]!.cash, true);
});

test("talking: the same tap sent twice, also at the same moment, is one note", async () => {
  const t = talker([reply([{ amount: 11.5 }])]);
  const [a, b] = await Promise.all([t.say("Lunch was 11.50", "tap"), t.say("Lunch was 11.50", "tap")]), c = await t.say("Lunch was 11.50", "tap");
  assert.deepEqual([a.id, a.id], [b.id, c.id]);
  assert.equal(t.asked.length, 1);
  assert.equal(t.purse.history().length, 1);
});

test("talking: when no AI answers, nothing is written and the note can be sent again", async () => {
  const t = talker([new Down("gemini", "busy", 503), new Down("gemini", "busy", 503), reply([{ amount: 11.5 }])]);
  await assert.rejects(t.say("Lunch was 11.50", "tap"), AiBusy);
  assert.deepEqual([t.purse.history().length, t.purse.messages().length], [0, 0]);
  await t.say("Lunch was 11.50", "tap");
  assert.equal(t.purse.history().length, 1);
});

test("talking: a want that doesn't fit is checked against the plan and the past", async () => {
  const t = talker([reply([{ kind: "want", amount: 65, name: "Speaker" }]), JSON.stringify({ items: [item({ kind: "want", amount: 80, name: "Headphones" })], question: "none", past: 1 })], () => Promise.resolve([1]));
  const first = await t.say("I want 65 for a speaker, mine sounds old");
  t.purse.answer(key(), first.data.want!, "wait");
  t.clock.now += 4 * HOUR;
  t.purse.answer(key(), first.data.want!, "keep");
  const a = await t.say("I want 80 for new headphones");
  assert.deepEqual(a.data.lines, [
    "That is more than the $30.00 you have left today.", "Your bills and savings stay covered, but each day until payday would drop from $30.00 to $25.29.",
    "On Dec 29 you wanted $65.00 for Speaker. You waited, then didn’t need it.",
  ]);
  assert.equal(a.data.past?.said, "I want 65 for a speaker, mine sounds old");
  assert.match(t.asked[1]!, /1\. I want 65 for a speaker/);
  assert.equal(t.purse.history().length, 0, "nothing is spent by asking");
});

test("talking: asking \"can I afford it\" changes nothing", async () => {
  const t = talker([reply([{ kind: "check", amount: 20, name: "Dinner" }])]);
  assert.deepEqual((await t.say("Can I afford a 20 dollar dinner?")).data.lines, ["Yes. You’d have $10.00 left for today."]);
  assert.equal(t.db.prepare("SELECT count(*) AS n FROM requests").get()!["n"], 0);
});

test("talking: the memory being down only means no reminder", async () => {
  const t = talker([reply([{ kind: "want", amount: 80, name: "Headphones" }])], () => Promise.reject(new Down("pinecone", "slow")));
  t.purse.answer(key(), t.purse.ask(key(), { name: "Speaker", amount: 6500, said: "" }).id, "drop");
  assert.equal((await t.say("I want 80 for headphones")).data.lines.length, 2);
});

test("talking: a missing amount is asked for, and the short answer needs no AI", async () => {
  const t = talker([reply([{ amount: 6, name: "Lunch" }, { amount: null, name: "Taxi", cash: true, category: "Transport" }])]);
  assert.deepEqual((await t.say("Lunch was 6 and I took a taxi, cash")).data.lines.at(-1), "How much for Taxi?");
  assert.equal(t.purse.history().length, 1);
  await t.say("it was 15 dollars");
  assert.deepEqual([t.asked.length, t.purse.history()[0]!.name, t.purse.history()[0]!.amount, t.purse.history()[0]!.cash], [1, "Taxi", 1500, true]);
  await t.say("15");
  assert.equal(t.asked.length, 2, "nothing is open any more, so this is a new note");
});

test("talking: a bill name that is only close waits for a yes", async () => {
  const t = talker([reply([{ kind: "bill_paid", amount: 20, name: "Cloud Pro", match: "Claude Pro" }])]), a = await t.say("Paid Cloud Pro 20");
  assert.deepEqual(a.data.lines, ["Did you pay your bill Claude Pro, $20.00?"]);
  assert.equal(t.purse.history().length, 0);
  assert.deepEqual(a.data.confirm, { billId: t.bills["Claude Pro"], amount: 2000, day: "2026-12-29", name: "Cloud Pro", cash: false });
});

test("talking: paying a bill, saving, trips, new bills, corrections and a worry", async () => {
  const t = talker([
    reply([{ kind: "bill_paid", amount: 900, name: "Rent", match: "Rent" }]), reply([{ kind: "save", amount: 50, name: "Savings", match: "Emergency money" }]), reply([{ kind: "save", amount: 5000, match: "Emergency money" }]),
    reply([{ kind: "trip", amount: 35, name: "Pharmacy" }]), reply([{ kind: "bill_new", amount: 40, name: "Internet", day: "2027-01-06" }]), reply([{ amount: 15 }]), reply([{ kind: "change", amount: 13 }]),
    reply([{ kind: "worry", amount: null, name: "Gym", match: "Gym" }]), reply([{ kind: "pay", amount: 2600, name: "Salary" }]), reply([{ amount: 32, name: "Rice", match: "Saturday market" }]),
  ]);
  const lines = async (said: string) => (await t.say(said)).data.lines;
  assert.deepEqual(await lines("I paid the rent, 900"), ["Rent is paid. Its money was already set aside.", "You have $30.00 left today."]);
  assert.deepEqual(await lines("Put 50 into emergency money"), ["$50.00 is now in Emergency money.", "Your daily amount is now $27.05."]);
  assert.deepEqual(await lines("Put 5000 into emergency money"), ["You can put in up to $460.00 without touching bills."]);
  assert.deepEqual(await lines("Tomorrow I go to the pharmacy with 35"), ["I set aside $35.00 for Pharmacy.", "Your daily amount is now $25.00."]);
  assert.deepEqual(await lines("New bill, internet, 40, due on January 6"), ["Internet is on your list, $40.00 every month, next on Jan 6.", "Your daily amount is now $22.64."]);
  await lines("Lunch was 15");
  assert.deepEqual(await lines("Lunch was 13, not 15, change it"), ["Changed Lunch from $15.00 to $13.00.", "You have $9.64 left today."]);
  assert.deepEqual(await lines("I can't keep up with the gym"), ["Noted. On the Bills page you can keep Gym, pause it or set its money aside."]);
  assert.match((await lines("My salary came in, 2600"))[0]!, /^Pay written down\. This plan now runs to /);
  assert.deepEqual((await lines("Rice at the market was 32"))[0], "Written down, from your Saturday market plan.");
  assert.equal(t.purse.trips().find((x) => x.name === "Saturday market")!.spent, 3200);
});

test("talking: if one part of a note is refused, the rest is still written", async () => {
  const t = talker([reply([{ amount: 6 }, { kind: "unsave", amount: 900, match: "Emergency money" }])]);
  assert.deepEqual((await t.say("Lunch 6, and take 900 out of savings")).data.lines, ["Written down.", "You can take out up to $150.00 here.", "You have $24.00 left today."]);
});

test("talking: every question gets its answer from the plan", async () => {
  const t = talker([""]), ask = async (q: string) => {
    const it = talker([reply([], q)]);
    return (await it.say("a question")).data.lines.join(" ");
  };
  assert.equal(await ask("left"), "You have $30.00 left today.");
  assert.equal(await ask("payday"), "Until payday on Jan 15 you can spend $510.00. That is $30.00 a day for 17 days.");
  assert.match(await ask("bills"), /^Rent is due on Friday and the money for it is ready\. Before payday: Rent \$900\.00, TV streaming \$17\.99/);
  assert.equal(await ask("spent"), "You have spent nothing yet this month.");
  assert.equal(await ask("savings"), "Emergency money has $150.00 of $1,000.00.");
  assert.equal(await ask("wait"), "No wait is running.");
  assert.equal(await ask("kept"), "You haven’t kept anything by waiting yet this month.");
  assert.equal(await ask("summary"), "Good morning, Dana. You have $30.00 for today. Rent is due on Friday and the money for it is ready.");
  assert.match(await ask("other"), /^I can write down/);
  assert.ok(t);
});

test("every sentence with money in it can be read aloud", () => {
  assert.equal(aloud("You have $30.00 left today.", "USD"), "You have 30 dollars left today.");
  assert.equal(aloud("It costs ₦4,500.50.", "NGN"), "It costs 4,500.50 Nigerian nairas.");
  assert.equal(aloud("KSh 1.00 left, was ¥5", "KES"), "1 Kenyan shilling left, was ¥5");
  assert.equal(aloud("Lunch. “Mine broke.”", "USD"), "Lunch. Mine broke.");
});

test("talking: the amounts until payday add up after spending too", async () => {
  const after = async (...spent: number[]) => {
    const t = talker([...spent.map((amount) => reply([{ amount }])), reply([], "payday")]);
    for (const n of spent) await t.say(`Lunch was ${n}`);
    return (await t.say("How much until payday?")).data.lines.join(" ");
  };
  assert.equal(await after(12), "Until payday on Jan 15 you can spend $498.00. That is $18.00 more today, then $30.00 a day.");
  assert.equal(await after(50), "Until payday on Jan 15 you can spend $460.00. Today’s amount is used, so that is $28.75 a day from tomorrow.");
});

test("talking: an empty purse isn't told that today's amount was used", () => {
  const { purse } = newPurse({ balance: 0 }), lines = decisionLines(purse.check(8000), purse.plan(), "USD");
  assert.deepEqual(lines, ["You have nothing to spend today.", "It would take $80.00 you don’t have."]);
});
