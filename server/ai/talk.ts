import { together } from "../db/open.ts";
import { Refused, type Message, type MessageData, type NewEntry, type Purse } from "../db/store.ts";
import { format } from "../../shared/money.ts";
import type { Chain } from "./chain.ts";
import { check, prompt, quickAnswer, type Item, type Known, type Reading } from "./note.ts";
import { hide } from "./numbers.ts";
import { answerLines, dailyLine, decisionLines, leftLine, pastEnd, pastLine, unclearLine } from "./say.ts";
import { localDay, shortDay } from "../../shared/days.ts";

export interface Helpers {
  chain: Chain;
  /** Finds earlier wants by meaning, best first. */
  find: (space: string, text: string, most: number) => Promise<number[]>;
}

/** Follow-up questions such as "How much for Taxi?" are answered for ten minutes. */
const STILL_OPEN = 10 * 60_000;

/** One conversation turn: words in, changes made, plain sentences out. */
export class Talk {
  private readonly help: Helpers;
  private readonly busy = new Map<string, Promise<Message>>();
  constructor(help: Helpers) {
    this.help = help;
  }

  /**
   * `spend` counts one message against the person's limit, and returns how to give it back. The same key again gives the
   * first answer, also while the first is still being worked on.
   */
  hear(purse: Purse, key: string, said: string, withoutGoogle = false, spend: () => () => void = () => () => undefined): Promise<Message> {
    const id = `${purse.id}:${key}`;
    let turn = this.busy.get(id);
    if (!turn) {
      turn = this.turn(purse, key, said, withoutGoogle, spend).finally(() => this.busy.delete(id));
      this.busy.set(id, turn);
    }
    return turn;
  }

  private async turn(purse: Purse, key: string, said: string, withoutGoogle: boolean, spend: () => () => void): Promise<Message> {
    const before = purse.reply(key);
    if (before) return before;
    const words = hide(said.replace(/\s+/g, " ").trim()).slice(0, 1000), last = purse.messages(1)[0];
    if (!words) throw new Refused("bad-input", "Say or type something first.");
    const known: Known = { ...purse.names(), past: [] };
    const open = last?.who === "app" && last.data.open && purse.now() - last.at < STILL_OPEN ? last.data.open : null;
    const quick = open && quickAnswer(open, words, known);
    if (quick) return this.apply(purse, key, words, quick, "code");
    const giveBack = spend();
    try {
      known.past = await this.alike(purse, words);
      const { value, by } = await this.help.chain.ask({ system: prompt(known), text: words }, withoutGoogle, (answer) => check(words, answer, known));
      return this.apply(purse, key, words, value, by);
    } catch (e) {
      giveBack();
      throw e;
    }
  }

  /** Earlier wants like this one. If the memory is down there is simply no reminder. */
  private async alike(purse: Purse, words: string): Promise<{ id: number; text: string }[]> {
    const past = purse.pastRequests();
    if (!past.length) return [];
    try {
      const ids = await this.help.find(purse.user().space, words, 3);
      return ids.flatMap((id) => past.find((r) => r.id === id) ?? []).map((r) => ({ id: r.id, text: hide(r.said || r.name) }));
    } catch (e) {
      console.warn(`No reminder this time: ${e instanceof Error ? e.message : "unknown"}`);
      return [];
    }
  }

  private apply(purse: Purse, key: string, said: string, r: Reading, by: string): Message {
    return together(purse.db, () => {
      const data: MessageData = { lines: [], by }, { currency } = purse.user(), m = (n: number) => format(n, currency), entries: NewEntry[] = [];
      let after: "left" | "daily" | null = null;
      const changed = (what: "left" | "daily") => (after = after === "left" ? "left" : what);
      const trying = (work: () => void) => {
        try {
          work();
        } catch (e) {
          if (!(e instanceof Refused)) throw e;
          data.lines.push(e.message);
        }
      };
      const sure = (i: Item) => i.kind !== "bill_paid" || i.sure;
      for (const i of r.items) if (["spent", "income", "pay"].includes(i.kind) || (i.kind === "bill_paid" && i.sure)) entries.push(toEntry(i));
      if (entries.length) trying(() => {
        data.entries = purse.add(`${key}.e`, entries);
        data.lines.push(...writtenLines(purse, r.items.filter(sure)));
        changed(entries.some((e) => !e.income && e.billId === undefined && e.day === purse.today()) || entries.some((e) => e.billId !== undefined) ? "left" : "daily");
      });
      for (const [n, i] of r.items.entries()) trying(() => {
        const k = `${key}.${n}`, amount = i.amount ?? 0;
        if (i.kind === "bill_paid" && !i.sure) {
          data.confirm = { billId: i.ref!, amount, day: i.day, name: i.name, cash: i.cash };
          data.lines.push(`Did you pay your bill ${purse.bills().find((b) => b.id === i.ref)!.name}, ${m(amount)}?`);
        } else if (i.kind === "want") {
          const { id, decision } = purse.ask(k, { name: i.name, amount, said });
          data.want = id;
          data.lines.push(...decisionLines(decision, purse.plan(), currency));
        } else if (i.kind === "check") data.lines.push(...decisionLines(purse.check(amount), purse.plan(), currency, true));
        else if (i.kind === "worry") {
          purse.worry(k, i.ref!);
          data.lines.push(`Noted. On the Bills page you can keep ${purse.bills().find((b) => b.id === i.ref)!.name}, pause it or set its money aside.`);
        } else if (i.kind === "save" || i.kind === "unsave") {
          const goal = purse.goals().find((g) => g.id === i.ref)!;
          purse.moveSavings(k, i.ref!, i.kind === "save" ? amount : -amount);
          data.lines.push(i.kind === "save" ? `${m(amount)} is now in ${goal.name}.` : `I took ${m(amount)} out of ${goal.name}.`);
          changed("daily");
        } else if (i.kind === "trip") {
          purse.addTrip(k, { name: i.name, items: "", amount });
          data.lines.push(`I set aside ${m(amount)} for ${i.name}.`);
          changed("daily");
        } else if (i.kind === "bill_new") {
          purse.addBill(k, { name: i.name, amount, nextDue: i.day, kind: "bill" });
          data.lines.push(`${i.name} is on your list, ${m(amount)} every month, next on ${shortDay(i.day)}.`);
          changed("daily");
        } else if (i.kind === "change") {
          const old = purse.lastNamed(i.name);
          if (!old) return void data.lines.push(`I couldn’t find ${i.name}. You can change it on the Activity page.`);
          purse.edit(k, old.id, { name: old.name, amount, category: old.category, cash: old.cash });
          data.entries = [...(data.entries ?? []), old.id];
          data.lines.push(`Changed ${old.name} from ${m(old.amount)} to ${m(amount)}.`);
          changed("left");
        }
      });
      if (r.question) data.lines.push(...answerLines(r.question, purse, purse.now()));
      const past = r.past !== null && data.lines.length && r.items.some((i) => i.kind === "want" || i.kind === "check") ? purse.pastRequests().find((x) => x.id === r.past) : undefined;
      if (past) {
        const day = localDay(past.decidedAt!, purse.user().zone);
        data.past = { said: past.said, day, end: pastEnd(past) };
        data.lines.push(pastLine(past, day, currency));
      }
      const plan = purse.plan();
      if (after) data.lines.push(after === "left" ? leftLine(plan, currency) : dailyLine(plan, currency));
      for (const u of r.unclear) data.lines.push(unclearLine(u, currency, purse.goals().map((g) => g.name)));
      const open = r.unclear.find((u) => u.why === "no-amount");
      if (open) data.open = open;
      return purse.keep(key, said, data);
    });
  }
}

const toEntry = (i: Item): NewEntry => ({
  name: i.name, amount: i.amount!, day: i.day, cash: i.cash, category: i.category, ...(i.kind === "income" || i.kind === "pay" ? { income: true, pay: i.kind === "pay" } : {}),
  ...(i.kind === "bill_paid" ? { billId: i.ref! } : i.kind === "spent" && i.ref !== null ? { tripId: i.ref } : {}),
});

function writtenLines(purse: Purse, items: Item[]): string[] {
  const lines: string[] = [], of = (kind: string) => items.filter((i) => i.kind === kind);
  for (const i of of("bill_paid")) lines.push(`${purse.bills().find((b) => b.id === i.ref)!.name} is paid. Its money was already set aside.`);
  if (of("pay").length) lines.push(`Pay written down. This plan now runs to ${shortDay(purse.plan().payday)}.`);
  const trips = [...new Set(of("spent").flatMap((i) => i.ref ?? []))].map((id) => purse.trips().find((t) => t.id === id)!.name);
  if (of("spent").length || of("income").length) lines.push(trips.length === 1 && of("spent").every((i) => i.ref !== null) ? `Written down, from your ${trips[0]} plan.` : of("spent").length ? "Written down." : "Money in, written down.");
  return lines;
}
