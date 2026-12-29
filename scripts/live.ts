/**
 * Calls every outside service for real, with made-up data. Run it where the addresses in .env.example are set.
 *   npm run live
 */
import { randomBytes } from "node:crypto";
import { readConfig } from "../server/config.ts";
import { openBox } from "../server/connectors/box.ts";
import { hear, speak } from "../server/connectors/deepgram.ts";
import { gemini } from "../server/connectors/gemini.ts";
import { Down } from "../server/connectors/http.ts";
import { lock, unlock } from "../server/connectors/lock.ts";
import { openrouter } from "../server/connectors/openrouter.ts";
import { openMemory } from "../server/connectors/pinecone.ts";
import { openWorkos } from "../server/connectors/workos.ts";

const c = readConfig(), space = `live-${randomBytes(6).toString("hex")}`;
let failed = 0;
async function check(name: string, work: () => Promise<string>) {
  const start = Date.now();
  try {
    const said = await work();
    console.log(`PASS ${name}: ${said} (${Date.now() - start} ms)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)} (${Date.now() - start} ms)`);
  }
}
function same(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
const answersOne = { system: 'Reply with only this JSON: {"sum": number}', text: "What is 19 plus 23?" };
const sum = (said: string) => same((JSON.parse(said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1)) as { sum: number }).sum, 42);

await Promise.all([
  check("Deepgram, both ways", async () => {
    const lines = ["Lunch was eleven dollars and fifty cents.", "Okay.", "You have 30 dollars left for today, and the money for Claude Pro is ready."];
    const clips = await Promise.all(lines.map((l) => speak(c, l)));
    const back = await hear(c, clips[2]!, "audio/mpeg", ["Claude Pro"]);
    if (!/30/.test(back.text)) throw new Error(`heard: ${back.text}`);
    return `heard "${back.text}"; letters a second: ${lines.map((l, i) => (l.length / (clips[i]!.length / 6000)).toFixed(1)).join(", ")}`;
  }),
  check("Pinecone", async () => {
    const m = openMemory(c);
    await Promise.all([[1, "Wanted 65 for a speaker, mine sounds old"], [2, "Wanted 40 for a taxi in the rain"], [3, "Wanted 90 for running shoes"]].map(([id, text]) => m.save(space, id as number, text as string)));
    let found: number[] = [];
    for (let n = 0; n < 20 && found.length < 3; n++) {
      await new Promise((go) => setTimeout(go, 500));
      found = await m.find(space, "I want new trainers", 3);
    }
    same(found[0], 3);
    same(await m.find(`${space}-other`, "I want new trainers", 3), []);
    await m.empty(space);
    for (let n = 0; n < 20 && found.length; n++) {
      await new Promise((go) => setTimeout(go, 500));
      found = await m.find(space, "I want new trainers", 3);
    }
    same(found, []);
    return "right past want first, another person sees nothing, empty after delete";
  }),
  check("Box", async () => {
    const box = openBox(c), key = randomBytes(32), data = randomBytes(200_000), name = `${randomBytes(8).toString("hex")}.locked`;
    const id = await box.save(space, name, lock(key, name, data));
    same(await box.save(space, name, lock(key, name, data)), id);
    if (!data.equals(unlock(key, name, await box.read(id)))) throw new Error("came back different");
    return "locked, saved twice as one file, read back and opened";
  }),
  check("WorkOS", async () => {
    const w = openWorkos(c), page = await fetch(w.start().url);
    if (!page.ok) throw new Error(`sign-in page answered ${page.status}`);
    same(await w.refresh("not-a-real-token"), null);
    await w.remove("user_00000000000000000000000000");
    return `sign-in page opens at ${new URL(page.url).host}, a wrong token is refused, the key works`;
  }),
  check("Gemini 3.5", async () => (sum(await gemini(c, "gemini-3.5-flash-lite")(answersOne)), "answered")),
  check("Gemini 3.1", async () => (sum(await gemini(c, "gemini-3.1-flash-lite")(answersOne)), "answered")),
  check("OpenRouter", async () => {
    const tried: string[] = [];
    for (const model of ["nvidia/nemotron-3.5-super-vl:free", "particle-ai/particle-1:free"]) {
      try {
        sum(await openrouter(c, model)(answersOne));
        return `${model} answered${tried.length ? `, after ${tried.join(", ")}` : ""}`;
      } catch (e) {
        if (!(e instanceof Down)) throw e;
        tried.push(`${model} ${e.kind}`);
      }
    }
    throw new Error(tried.join(", "));
  }),
]);
process.exit(failed ? 1 : 0);
