/**
 * Goes through the running app as a visitor, with the real services behind it. Uses about 6 AI messages.
 *   npm run journey -- http://localhost:8081
 */
import { readConfig } from "../server/config.ts";
import { speak } from "../server/connectors/deepgram.ts";
import type { State } from "../server/routes/state.ts";
import { sample } from "../shared/sample.ts";

const site = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, ""), today = new Date().toISOString().slice(0, 10);
let cookie = "", failed = 0, taps = 0;
async function go(method: string, path: string, body?: unknown, type = "application/json") {
  const r = await fetch(site + path, { method, headers: { cookie, origin: site, ...(body === undefined ? {} : { "content-type": type }) }, ...(body === undefined ? {} : { body: body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body) }) });
  const set = r.headers.getSetCookie()[0]?.split(";")[0];
  if (set) cookie = set;
  return r;
}
async function get<T = State>(method: string, path: string, body?: unknown, type?: string): Promise<T> {
  const r = await go(method, path, body, type);
  if (!r.ok) throw new Error(`${path} answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}
const key = () => `journey-${++taps}`, note = (text: string) => get("POST", "/api/note", { key: key(), text }), tap = (what: string, more: object = {}) => get("POST", "/api/do", { key: key(), what, ...more });
const last = (s: State) => s.messages.at(-1)!, must = (ok: boolean, what: string) => {
  if (!ok) throw new Error(what);
};
async function step(name: string, work: () => Promise<string>) {
  const start = Date.now();
  try {
    const said = await work();
    console.log(`PASS ${name} (${Date.now() - start} ms): ${said}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} (${Date.now() - start} ms): ${e instanceof Error ? e.message : String(e)}`);
  }
}

await step("Try it", async () => {
  const s = await get("POST", "/api/try", { ...sample(today, "USD"), currency: "USD", country: "NG", zone: "Africa/Lagos" });
  must(s.plan.daily > 0 && s.bills.length === 6, "the sample purse is not right");
  return `${s.plan.daily / 100} a day, ${s.entries.length} entries`;
});
await step("A typed note", async () => {
  const s = await note("Lunch was 11.50 and I took a taxi for 6, cash");
  must(s.entries.some((e) => e.amount === 1150) && s.entries.some((e) => e.amount === 600 && e.cash), "not written down");
  return `${last(s).data.by}: ${last(s).data.lines.join(" / ")}`;
});
await step("A spoken note", async () => {
  const sound = await speak(readConfig(), "I paid 4 dollars and 20 cents for coffee this morning."), s = await get("POST", `/api/voice?key=${key()}`, sound, "audio/mpeg");
  must(s.entries.some((e) => e.amount === 420), `heard: ${s.messages.at(-2)?.text}`);
  const clips = await Promise.all(last(s).data.lines.map((_, n) => go("GET", `/api/sound/${last(s).id}/${n}`)));
  must(clips.every((c) => c.ok), "a sentence could not be spoken");
  return `heard "${s.messages.at(-2)?.text}", ${clips.length} sentences spoken`;
});
await step("A want, the wait and the reminder", async () => {
  const s = await note("I want 90 for new running shoes, mine hurt"), id = s.asking!.id;
  must(s.asking!.decision.kind === "wait", "it should ask to wait");
  await tap("answer", { id, action: "wait" });
  await new Promise((r) => setTimeout(r, 21_000));
  const kept = await tap("answer", { id, action: "keep" });
  must(kept.waiting === null, "the wait did not end");
  await new Promise((r) => setTimeout(r, 3000)); // the memory needs a moment before it can be searched
  const again = await note("I want new trainers for 70");
  must(last(again).data.past != null, `no reminder of the shoes: ${last(again).data.lines.join(" / ")}`);
  await tap("answer", { id: again.asking!.id, action: "drop" });
  return last(again).data.lines.join(" / ");
});
await step("A sample receipt", async () => {
  const r = await get<{ amount: number; to: string; file: string }>("POST", "/api/receipt", { sample: 0 });
  must(r.amount === 4200 && /corner hardware/i.test(r.to), `read ${r.amount} to ${r.to}`);
  const s = await tap("receipt", { file: r.file, name: r.to, amount: r.amount, day: today }), id = s.entries.find((e) => e.receipt)!.id;
  await new Promise((go) => setTimeout(go, 4000));
  const f = await go("GET", `/api/file/${id}`);
  must(f.ok && f.headers.get("content-type") === "image/jpeg", `the picture answered ${f.status}`);
  return `${r.amount / 100} to ${r.to}, saved and opened again (${(await f.arrayBuffer()).byteLength} bytes)`;
});
await step("The monthly report", async () => {
  const month = today.slice(0, 7), open = async () => { const r = await go("GET", `/api/report/${month}/file`), page = await r.text(); must(r.ok, `the report answered ${r.status}`); return page; };
  await tap("report", { month });
  await new Promise((r) => setTimeout(r, 4000));
  must(!(await open()).includes("Journey tea"), "the report holds something that was never written down");
  await tap("add", { items: [{ name: "Journey tea", amount: 150 }] });
  await tap("report", { month });
  await new Promise((r) => setTimeout(r, 4000));
  must((await open()).includes("Journey tea"), "the new report is not the one that opens");
  return "saved, opened, changed, saved and opened again";
});
await step("Delete everything", async () => {
  const r = await get<{ memory: boolean }>("POST", "/api/forget", { confirm: "DELETE" });
  must(r.memory, "Pinecone still has something");
  must((await go("GET", "/api/me")).status === 401, "still signed in");
  return "gone here and at Pinecone";
});
process.exit(failed ? 1 : 0);
