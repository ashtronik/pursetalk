/**
 * Asks the real AIs to read the graded notes. Run it where the addresses in .env.example are set. Takes about 5 minutes,
 * because the free limit is 15 a minute.
 *   npm run grade            as the app does it: the next AI helps when one is busy or slow
 *   npm run grade -- some    the same with every third note
 *   npm run grade -- each    every AI alone: all notes with both Gemini models, 20 with the backup
 */
import { Chain, providers } from "../server/ai/chain.ts";
import { Meter } from "../server/ai/meter.ts";
import { check, prompt } from "../server/ai/note.ts";
import { hide } from "../server/ai/numbers.ts";
import { readConfig } from "../server/config.ts";
import { openDb } from "../server/db/open.ts";
import { grade, known } from "../tests/grade.ts";
import { NOTES } from "../tests/notes.ts";

const db = openDb(":memory:"), faults = new Map<string, number>();
console.warn = (fault: string) => void faults.set(fault, (faults.get(fault) ?? 0) + 1);
let harm = 0;
const all = providers(readConfig()), alone = all.filter((p) => !p.name.startsWith("gemma") && !p.name.startsWith("particle")).map((p) => ({ name: p.name, list: [p] }));
if (!all.length) throw new Error("No AI address is set, so nothing was graded.");
await Promise.all((process.argv[2] === "each" ? alone : [{ name: "The app", list: all }]).map(async ({ name, list }) => {
  const notes = list[0]!.google && process.argv[2] !== "some" ? NOTES : NOTES.filter((_, n) => n % 3 === 0).slice(0, 22), chain = new Chain(list, new Meter(db)), by = new Map<string, number>(), count = { right: 0, asked: 0, wrong: 0, none: 0 }, times: number[] = [], lines: string[] = [];
  await Promise.all(notes.map(async (n, at) => {
    await new Promise((go) => setTimeout(go, at * (62_000 / list[0]!.perMinute))); // spread out evenly, so the limit per minute holds
    const start = Date.now(), said = hide(n.said), k = known(n);
    try {
      const { value, by: who } = await chain.ask({ system: prompt(k), text: said }, false, (answer) => check(said, answer, k)), { mark, why } = grade(n, value);
      times.push(Date.now() - start);
      by.set(who, (by.get(who) ?? 0) + 1);
      count[mark]++;
      if (mark !== "right") lines.push(`  ${mark}: "${n.said}" -> ${why}`);
    } catch (e) {
      count.none++;
      lines.push(`  no answer: "${n.said}" (${e instanceof Error ? e.message : "unknown"})`);
    }
  }));
  harm += count.wrong;
  times.sort((a, b) => a - b);
  console.log(`${name}: ${count.right} of ${notes.length} right, ${count.asked} asked again, ${count.wrong} WRONG, ${count.none} without an answer; middle ${times[times.length >> 1] ?? 0} ms, slowest ${times.at(-1) ?? 0} ms`);
  console.log(`  answered by ${[...by].map(([w, n]) => `${w} ${n}`).join(", ")}; over 5 s: ${times.filter((ms) => ms > 5000).length}`);
  for (const l of lines) console.log(l);
}));
console.log(`Faults on the way: ${[...faults].map(([f, n]) => `${n} x ${f}`).join(", ") || "none"}`);
db.close();
process.exit(harm ? 1 : 0);
