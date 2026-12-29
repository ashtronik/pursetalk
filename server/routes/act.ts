import { answeredLines, decisionLines } from "../ai/say.ts";
import { Refused, type NewEntry, type Purse } from "../db/store.ts";
import type { Action } from "../engine/types.ts";

type Body = Record<string, unknown>;
const ACTIONS: readonly unknown[] = ["take", "part", "wait", "urgent", "drop", "keep"] satisfies Action[];
const isObject = (v: unknown): v is Body => typeof v === "object" && v !== null && !Array.isArray(v);
const wrong = () => new Refused("bad-input", "That can’t be done.");

function id(v: unknown): number {
  if (!Number.isSafeInteger(v)) throw new Refused("not-found");
  return v as number;
}
/** Only the named fields go on, so nothing unexpected can slip through. */
const pick = (b: Body, ...names: string[]) => Object.fromEntries(names.filter((n) => b[n] !== undefined).map((n) => [n, b[n]]));

/** What each button does. The purse checks every value itself, so these casts promise nothing. */
export const DOES: Record<string, (p: Purse, key: string, b: Body) => void> = {
  add: (p, key, b) => {
    if (!Array.isArray(b["items"]) || !b["items"].every(isObject)) throw wrong();
    p.add(key, b["items"].map((i) => pick(i, "name", "amount", "day", "income", "pay", "category", "cash", "billId", "tripId") as unknown as NewEntry));
  },
  edit: (p, key, b) => p.edit(key, id(b["id"]), pick(b, "name", "amount", "category", "cash") as Parameters<Purse["edit"]>[2]),
  remove: (p, key, b) => p.remove(key, id(b["id"])),
  restore: (p, key, b) => p.restore(key, id(b["id"])),
  balance: (p, key, b) => p.setBalance(key, b["amount"] as number),
  check: (p, key, b) => {
    // From the "Can I afford this?" pop-up: it becomes a want to decide on.
    const want = p.ask(`${key}.ask`, { name: b["name"] as string, amount: b["amount"] as number, said: "" });
    p.keep(key, "", { lines: decisionLines(want.decision, p.plan(), p.user().currency), want: want.id });
  },
  answer: (p, key, b) => {
    const action = b["action"], want = id(b["id"]);
    if (!ACTIONS.includes(action)) throw wrong();
    const { entryId } = p.answer(`${key}.answer`, want, action as Action, pick(b, "reason", "part"));
    const taken = p.history().find((e) => e.id === entryId)?.amount ?? 0;
    p.keep(key, "", { lines: answeredLines(p.request(want), taken, p), ...(entryId === null ? {} : { entries: [entryId] }) });
  },
  "bill.add": (p, key, b) => void p.addBill(key, pick(b, "name", "amount", "nextDue", "kind") as Parameters<Purse["addBill"]>[1]),
  "bill.edit": (p, key, b) => p.editBill(key, id(b["id"]), pick(b, "name", "amount", "nextDue", "kind") as Parameters<Purse["editBill"]>[2]),
  "bill.pay": (p, key, b) => void p.payBill(key, id(b["id"]), pick(b, "amount", "day")),
  "bill.pause": (p, key, b) => p.pauseBill(key, id(b["id"]), b["paused"] === true),
  "bill.worry": (p, key, b) => {
    if (b["answer"] !== "keep" && b["answer"] !== "pause" && b["answer"] !== "aside") throw wrong();
    p.answerWorry(key, id(b["id"]), b["answer"]);
  },
  "bill.remove": (p, key, b) => p.removeBill(key, id(b["id"])),
  "bill.restore": (p, key, b) => p.restoreBill(key, id(b["id"])),
  "goal.add": (p, key, b) => void p.addGoal(key, pick(b, "name", "target", "elsewhere") as Parameters<Purse["addGoal"]>[1]),
  "goal.edit": (p, key, b) => p.editGoal(key, id(b["id"]), pick(b, "name", "target") as Parameters<Purse["editGoal"]>[2]),
  "goal.move": (p, key, b) => p.moveSavings(key, id(b["id"]), b["amount"] as number),
  "goal.remove": (p, key, b) => p.removeGoal(key, id(b["id"])),
  "goal.restore": (p, key, b) => p.restoreGoal(key, id(b["id"])),
  "trip.add": (p, key, b) => void p.addTrip(key, pick(b, "name", "items", "amount") as Parameters<Purse["addTrip"]>[1]),
  "trip.edit": (p, key, b) => p.editTrip(key, id(b["id"]), pick(b, "name", "items", "amount") as Parameters<Purse["editTrip"]>[2]),
  "trip.finish": (p, key, b) => p.finishTrip(key, id(b["id"]), b["cost"] as number),
  "trip.remove": (p, key, b) => p.removeTrip(key, id(b["id"])),
  "trip.restore": (p, key, b) => p.restoreTrip(key, id(b["id"])),
  settings: (p, key, b) => p.settings(key, pick(b, "payday", "waitMinutes", "currency", "country", "zone", "voice")),
};
