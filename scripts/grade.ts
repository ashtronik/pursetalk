/**
 * Asks the real AIs to read the graded notes. Run it where the addresses in .env.example are set.
 *   npm run grade            every note with both Gemini models, 20 notes with the backup
 *   npm run grade -- 10      only the first 10 notes
 * It stays under half of a day's free calls: 64 of 500 for each Gemini model, 20 of 50 for the backup.
 */
import { Chain, providers } from "../server/ai/chain.ts";
import { Meter } from "../server/ai/meter.ts";
import { check, prompt } from "../server/ai/note.ts";
import { hide } from "../server/ai/numbers.ts";
import { readConfig } from "../server/config.ts";
import { openDb } from "../server/db/open.ts";
import { grade, known } from "../tests/grade.ts";
import { NOTES } from "../tests/notes.ts";

const most = Number(process.argv[2] ?? NOTES.length), db = openDb(":memory:");
console.warn = () => undefined; // each fault is counted below
let harm = 0;
const list = providers(readConfig()).filter((p) => !p.name.startsWith("gemma") && !p.name.startsWith("particle"));
if (!list.length) throw new Error("No AI address is set, so nothing was graded.");
await Promise.all(list.map(async (p) => {
  const notes = p.google ? NOTES.slice(0, most) : NOTES.filter((_, n) => n % 3 === 0).slice(0, Math.min(20, most)), chain = new Chain([p], new Meter(db)), count = { right: 0, asked: 0, wrong: 0, none: 0 }, times: number[] = [], lines: string[] = [];
  await Promise.all(notes.map(async (n, at) => {
    await new Promise((go) => setTimeout(go, at * (62_000 / p.perMinute))); // spread out evenly, so the limit per minute holds
    const start = Date.now(), said = hide(n.said), k = known(n);
    try {
      const { value } = await chain.ask({ system: prompt(k), text: said }, false, (answer) => check(said, answer, k)), { mark, why } = grade(n, value);
      times.push(Date.now() - start);
      count[mark]++;
      if (mark !== "right") lines.push(`  ${mark}: "${n.said}" -> ${why}`);
    } catch (e) {
      count.none++;
      lines.push(`  no answer: "${n.said}" (${e instanceof Error ? e.message : "unknown"})`);
    }
  }));
  harm += count.wrong;
  times.sort((a, b) => a - b);
  console.log(`${p.name}: ${count.right} of ${notes.length} right, ${count.asked} asked again, ${count.wrong} WRONG, ${count.none} without an answer; middle ${times[times.length >> 1] ?? 0} ms, slowest ${times.at(-1) ?? 0} ms`);
  for (const l of lines) console.log(l);
}));
db.close();
process.exit(harm ? 1 : 0);
