import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb, together } from "../server/db/open.ts";
import { createUser, Purse, Refused } from "../server/db/store.ts";
import { Clock, DAY, key, newPurse, person, samplePurse } from "./db.ts";

const refused = (code: string) => (e: unknown) => e instanceof Refused && e.code === code;

test("the approved preview's purse, saved and read back, gives 30.00 a day", () => {
  const p = samplePurse().purse.plan();
  assert.deepEqual([p.start, p.bills, p.savings, p.plans, p.safe, p.days, p.daily], [191200, 108000, 15000, 17200, 51000, 17, 3000]);
});

test("one note can hold many entries, and all of them are saved or none", () => {
  const { purse } = samplePurse();
  const ids = purse.add(key(), [{ name: "Coffee", amount: 300 }, { name: "Bus", amount: 200, cash: true, category: "Transport" }]);
  assert.equal(ids.length, 2);
  assert.equal(purse.plan().left, 2500);
  assert.throws(() => purse.add(key(), [{ name: "Tea", amount: 100 }, { name: "Nothing", amount: 0 }]), refused("bad-input"));
  assert.equal(purse.history().length, 2, "the tea was not kept on its own");
});

test("every entry says which rule it followed", () => {
  const { purse, bills, market } = samplePurse(), rule = (id: number | undefined) => purse.history().find((e) => e.id === id)?.rule;
  const [a, b] = purse.add(key(), [{ name: "Lunch", amount: 2500 }, { name: "Dinner", amount: 2500 }]);
  assert.equal(rule(a), "Inside today’s amount");
  assert.equal(rule(b), "Over today’s amount");
  assert.equal(rule(purse.add(key(), [{ name: "Rice", amount: 900, tripId: market }])[0]), "From the Saturday market plan");
  assert.equal(rule(purse.payBill(key(), bills["Rent"]!)), "From the money set aside for it");
  assert.equal(rule(purse.add(key(), [{ name: "Taxi", amount: 1400, day: "2026-12-28" }])[0]), "Before you gave your balance");
  assert.equal(rule(purse.add(key(), [{ name: "Salary", amount: 260000, income: true }])[0]), "Bills and savings kept first");
});

test("editing keeps the old version, and the plan follows the new one", () => {
  const { purse, db } = samplePurse(), [id] = purse.add(key(), [{ name: "Coffee", amount: 300 }]) as [number];
  purse.edit(key(), id, { name: "Coffee", amount: 400, category: "Food", cash: true });
  assert.equal(purse.plan().spentToday, 400);
  assert.deepEqual(purse.history().map((e) => [e.id, e.amount, e.cash, e.edited]), [[id, 400, true, true]]);
  assert.deepEqual(db.prepare("SELECT change, amount FROM versions WHERE entry_id = ? ORDER BY id").all(id).map((r) => ({ ...r })), [{ change: "add", amount: 300 }, { change: "edit", amount: 400 }]);
});

test("deleting gives the money back to the plan, and Put back takes it again", () => {
  const { purse } = samplePurse(), [id] = purse.add(key(), [{ name: "Lunch", amount: 1150 }]) as [number];
  purse.remove(key(), id);
  assert.equal(purse.plan().left, 3000);
  assert.equal(purse.history()[0]!.deleted, true);
  assert.throws(() => purse.edit(key(), id, { name: "Lunch", amount: 5, category: "Food", cash: false }), refused("deleted"));
  purse.restore(key(), id);
  assert.equal(purse.plan().left, 1850);
  assert.equal(purse.history()[0]!.deleted, false);
});

test("an entry moved to Money in becomes income, and back", () => {
  const { purse } = samplePurse(), [id] = purse.add(key(), [{ name: "Refund", amount: 1700 }]) as [number];
  purse.edit(key(), id, { name: "Refund", amount: 1700, category: "Money in", cash: false });
  assert.equal(purse.plan().daily, 3100);
  purse.edit(key(), id, { name: "Refund", amount: 1700, category: "Other", cash: false });
  assert.deepEqual([purse.plan().daily, purse.plan().spentToday], [3000, 1700]);
});

test("paying a bill moves it to next month; deleting the payment brings it back", () => {
  const { purse, bills } = samplePurse(), rent = () => purse.bills().find((b) => b.name === "Rent")!;
  const id = purse.payBill(key(), bills["Rent"]!);
  assert.equal(rent().nextDue, "2027-02-01");
  assert.equal(purse.plan().daily, 3000);
  purse.remove(key(), id);
  assert.equal(rent().nextDue, "2027-01-01");
  purse.payBill(key(), bills["Rent"]!, { amount: 90500 });
  assert.equal(purse.plan().safe, 50500, "it cost 5.00 more than planned");
  purse.restore(key(), id);
  assert.equal(rent().nextDue, "2027-03-01", "a second payment covers the next month, not the same one twice");
});

test("a bill on the 31st keeps its day when only its price is edited in February", () => {
  const clock = new Clock(), { purse } = newPurse({}, undefined, clock);
  const id = purse.addBill(key(), { name: "Storage", amount: 1000, nextDue: "2027-01-31", kind: "bill" });
  purse.payBill(key(), id);
  assert.equal(purse.bills()[0]!.nextDue, "2027-02-28");
  purse.editBill(key(), id, { name: "Storage", amount: 1200, nextDue: "2027-02-28", kind: "bill" });
  purse.payBill(key(), id);
  assert.equal(purse.bills()[0]!.nextDue, "2027-03-31");
});

test("a price rise is remembered, and forgotten when the price goes back", () => {
  const { purse, bills } = samplePurse(), tv = bills["TV streaming"]!, now = () => purse.bills().find((b) => b.id === tv)!;
  const set = (amount: number) => purse.editBill(key(), tv, { name: "TV streaming", amount, nextDue: "2027-01-03", kind: "sub" });
  set(1999);
  assert.equal(now().was, 1799);
  purse.editBill(key(), tv, { name: "TV", amount: 1999, nextDue: "2027-01-03", kind: "sub" });
  assert.equal(now().was, 1799, "a new name is not a new price");
  set(1799);
  assert.equal(now().was, null);
});

test("bills can be paused, worried about, deleted and put back", () => {
  const { purse, bills } = samplePurse(), gym = bills["Gym"]!, now = () => purse.bills().find((b) => b.id === gym);
  purse.worry(key(), gym);
  assert.equal(now()!.worried, true);
  purse.answerWorry(key(), gym, "pause");
  assert.deepEqual([now()!.worried, now()!.paused, purse.plan().bills], [false, true, 108000 - 2901]);
  purse.pauseBill(key(), gym, false);
  assert.equal(purse.plan().bills, 108000);
  purse.worry(key(), gym);
  purse.answerWorry(key(), gym, "aside");
  assert.deepEqual([now()!.worried, now()!.paused], [false, false]);
  purse.removeBill(key(), gym);
  assert.equal(now(), undefined);
  assert.equal(purse.plan().bills, 108000 - 2901);
  purse.restoreBill(key(), gym);
  assert.equal(purse.plan().bills, 108000);
});

test("savings can't take money that bills or today's spending already used", () => {
  const { purse, goal } = samplePurse();
  purse.add(key(), [{ name: "Lunch", amount: 1000 }]);
  assert.throws(() => purse.moveSavings(key(), goal, 50001), refused("too-much"));
  purse.moveSavings(key(), goal, 50000);
  assert.deepEqual([purse.plan().savings, purse.plan().short], [65000, 0]);
  assert.throws(() => purse.moveSavings(key(), goal, -65001), refused("too-much"));
  purse.moveSavings(key(), goal, -65000);
  assert.equal(purse.plan().savings, 0);
  assert.throws(() => purse.moveSavings(key(), goal, 0), refused("bad-input"));
});

test("money saved elsewhere is shown in the goal but can't be taken out here", () => {
  const { purse } = newPurse(), id = purse.addGoal(key(), { name: "Laptop", target: 90000, elsewhere: 18500 });
  assert.equal(purse.goals()[0]!.saved, 18500);
  assert.equal(purse.plan().savings, 0);
  assert.throws(() => purse.moveSavings(key(), id, -100), refused("too-much"));
});

test("deleting a goal frees its money, and putting it back sets it aside again", () => {
  const { purse, goal } = samplePurse();
  purse.removeGoal(key(), goal);
  assert.equal(purse.plan().savings, 0);
  purse.restoreGoal(key(), goal);
  assert.equal(purse.plan().savings, 15000);
});

test("a trip compares the plan with what it really cost", () => {
  const { purse, market } = samplePurse(), trip = () => purse.trips().find((t) => t.id === market)!;
  purse.add(key(), [{ name: "Rice", amount: 4000, tripId: market }]);
  assert.deepEqual([trip().spent, trip().closed, purse.plan().plans], [4000, false, 13200]);
  assert.throws(() => purse.finishTrip(key(), market, 3999), refused("too-little"));
  purse.finishTrip(key(), market, 10500);
  assert.deepEqual([trip().spent, trip().closed, purse.plan().plans], [10500, true, 5200]);
  assert.equal(purse.plan().safe, 51000 + 1500, "1,500 under budget goes back to the month");
  purse.finishTrip(key(), market, 12500);
  assert.equal(trip().spent, 12500, "a later correction only adds the difference");
  purse.removeTrip(key(), market);
  assert.equal(purse.trips().length, 1);
  assert.equal(purse.plan().balance, 191200 - 12500, "the money is still spent");
  purse.restoreTrip(key(), market);
  assert.equal(purse.trips().length, 2);
});

test("a corrected balance counts from now", () => {
  const { purse, clock } = samplePurse();
  purse.add(key(), [{ name: "Lunch", amount: 1150 }]);
  purse.setBalance(key(), 180000);
  assert.deepEqual([purse.plan().balance, purse.plan().spentToday], [180000, 1150]);
  purse.add(key(), [{ name: "Tea", amount: 200 }]);
  clock.now += DAY;
  assert.equal(purse.plan().balance, 179800);
});

test("changing the currency keeps the numbers, follows its decimals and can be undone without loss", () => {
  const { purse, goal } = samplePurse(), before = purse.plan();
  purse.add(key(), [{ name: "Lunch", amount: 1150 }]);
  purse.settings(key(), { currency: "JPY" });
  assert.deepEqual([purse.plan().start - purse.plan().spentToday, purse.plan().spentToday, purse.plan().savings], [1900, 12, 150]);
  assert.equal(purse.plan().bills, 900 + 18 + 45 + 68 + 20 + 29);
  purse.moveSavings(key(), goal, 10);
  purse.settings(key(), { currency: "USD" });
  assert.deepEqual([purse.plan().spentToday, purse.plan().savings, purse.plan().bills], [1150, 16000, before.bills]);
});

test("wrong input is refused in the data layer, not only in the form", () => {
  const { purse, goal } = samplePurse(), long = "x".repeat(41);
  const add = (e: object) => () => purse.add(key(), [{ name: "Lunch", amount: 100, ...e }]);
  for (const bad of [{ amount: 1.5 }, { amount: -5 }, { amount: NaN }, { amount: 99999999901 }, { amount: "5" }, { name: "" }, { name: "   " }, { name: long }, { day: "2026-12-30" }, { day: "yesterday" }, { tripId: 999 }, { billId: 999 }, { category: long }])
    assert.throws(add(bad), (e: unknown) => e instanceof Refused, JSON.stringify(bad));
  assert.throws(() => purse.add(key(), []), refused("bad-input"));
  assert.throws(() => purse.add("", [{ name: "Lunch", amount: 100 }]), refused("bad-input"));
  for (const bad of [{ payday: "2026-12-29" }, { payday: "2028-12-29" }, { waitMinutes: 5 }, { currency: "ZZZ" }, { zone: "Mars/Base" }]) assert.throws(() => purse.settings(key(), bad), refused("bad-input"), JSON.stringify(bad));
  assert.throws(() => purse.addBill(key(), { name: "Rent", amount: 1, nextDue: "2026-12-28", kind: "bill" }), refused("bad-input"));
  assert.throws(() => purse.moveSavings(key(), goal, 0.5), refused("bad-input"));
  assert.throws(() => createUser(openDb(":memory:"), person({ balance: -1 }), new Clock().read), refused("bad-input"));
  assert.equal(purse.history().length, 0);
});

test("the day changes at the user's midnight", () => {
  const { purse, clock } = samplePurse();
  purse.add(key(), [{ name: "Dinner", amount: 1000 }]);
  clock.now = Date.UTC(2026, 11, 29, 22, 59);
  assert.equal(purse.plan().spentToday, 1000);
  clock.now = Date.UTC(2026, 11, 29, 23, 0);
  assert.deepEqual([purse.plan().spentToday, purse.plan().days], [0, 16]);
});

test("my data can be downloaded in full, without the file key", () => {
  const { purse } = samplePurse();
  purse.add(key(), [{ name: "Lunch", amount: 1150 }]);
  const all = JSON.stringify(purse.everything());
  for (const part of ["Lunch", "Rent", "Emergency money", "Saturday market", "USD"]) assert.ok(all.includes(part), part);
  assert.ok(!all.includes("file_key"));
});

test("one person can never read or change another's money", () => {
  const db = openDb(":memory:"), clock = new Clock(), a = samplePurse({}, db, clock), b = samplePurse({}, db, clock);
  const [entry] = a.purse.add(key(), [{ name: "Secret", amount: 700 }]) as [number], want = a.purse.ask(key(), { name: "Secret ring", amount: 9000, said: "I want a ring" }).id;
  const before = JSON.stringify(a.purse.everything());
  const tries: [string, () => unknown][] = [
    ["edit", () => b.purse.edit(key(), entry, { name: "x", amount: 1, category: "Food", cash: false })], ["remove", () => b.purse.remove(key(), entry)], ["restore", () => b.purse.restore(key(), entry)],
    ["answer", () => b.purse.answer(key(), want, "drop")], ["payBill", () => b.purse.payBill(key(), a.bills["Rent"]!)], ["pauseBill", () => b.purse.pauseBill(key(), a.bills["Rent"]!, true)], ["worry", () => b.purse.worry(key(), a.bills["Rent"]!)],
    ["editBill", () => b.purse.editBill(key(), a.bills["Rent"]!, { name: "x", amount: 1, nextDue: "2027-01-01", kind: "bill" })], ["removeBill", () => b.purse.removeBill(key(), a.bills["Rent"]!)], ["restoreBill", () => b.purse.restoreBill(key(), a.bills["Rent"]!)],
    ["moveSavings", () => b.purse.moveSavings(key(), a.goal, 1)], ["editGoal", () => b.purse.editGoal(key(), a.goal, { name: "x", target: 1 })], ["removeGoal", () => b.purse.removeGoal(key(), a.goal)], ["restoreGoal", () => b.purse.restoreGoal(key(), a.goal)],
    ["editTrip", () => b.purse.editTrip(key(), a.market, { name: "x", items: "", amount: 1 })], ["finishTrip", () => b.purse.finishTrip(key(), a.market, 1)], ["removeTrip", () => b.purse.removeTrip(key(), a.market)], ["restoreTrip", () => b.purse.restoreTrip(key(), a.market)],
    ["add to a trip", () => b.purse.add(key(), [{ name: "x", amount: 1, tripId: a.market }])], ["add to a bill", () => b.purse.add(key(), [{ name: "x", amount: 1, billId: a.bills["Rent"]! }])], ["request", () => b.purse.request(want)],
  ];
  for (const [name, attempt] of tries) assert.throws(attempt, refused("not-found"), name);
  assert.equal(JSON.stringify(a.purse.everything()), before);
  assert.ok(!JSON.stringify(b.purse.everything()).includes("Secret"));
  assert.throws(() => new Purse(db, 999, clock.read).plan(), refused("not-found"));
  // Even a mistake in our own code can't tie one person's entry to another's bill: the database refuses it.
  db.prepare("INSERT INTO entries (user_id, created_at) VALUES (?, 1)").run(b.id);
  assert.throws(() => db.prepare("INSERT INTO versions (entry_id, user_id, change, name, amount, currency, day, bucket, category, cash, pay, bill_id, bill_due, rule, created_at) VALUES ((SELECT max(id) FROM entries), ?, 'add', 'x', 1, 'USD', '2026-12-29', 'bill', 'Bills', 0, 0, ?, '2027-01-01', '', 1)").run(b.id, a.bills["Rent"]!), /FOREIGN KEY/);
});

test("a smaller step that fails undoes only itself", () => {
  const { db, purse } = newPurse();
  together(db, () => {
    purse.add(key(), [{ name: "Lunch", amount: 500 }]);
    assert.throws(() => purse.add(key(), [{ name: "Tea", amount: 200 }, { name: "Cake", amount: -1 }]), Refused);
    purse.add(key(), [{ name: "Bus", amount: 300 }]);
  });
  assert.deepEqual(purse.history().map((e) => e.name), ["Bus", "Lunch"]);
  assert.throws(() => together(db, () => {
    purse.add(key(), [{ name: "Taxi", amount: 900 }]);
    throw new Error("the outer one fails");
  }));
  assert.equal(purse.history().length, 2);
});

test("a bill owes nothing for the months it was paused, and still owes what was late before", () => {
  const { purse, clock } = newPurse(), day = (d: string) => void (clock.now = Date.parse(`${d}T09:00:00Z`)), of = (id: number) => purse.bills().find((b) => b.id === id)!;
  const gym = purse.addBill(key(), { name: "Gym", amount: 2901, nextDue: "2027-01-12", kind: "sub" }), phone = purse.addBill(key(), { name: "Phone", amount: 4500, nextDue: "2027-01-02", kind: "bill" });
  purse.pauseBill(key(), gym, true);
  day("2027-01-05");
  purse.pauseBill(key(), phone, true);
  day("2027-01-06");
  purse.pauseBill(key(), phone, false);
  assert.deepEqual([of(phone).nextDue, of(phone).late], ["2027-01-02", ["2027-01-02"]], "it was already late when it was paused");
  purse.payBill(key(), phone);
  day("2027-03-01");
  assert.deepEqual([of(gym).nextDue, of(gym).late], ["2027-03-12", []], "a paused one shows the date that comes next");
  purse.checkUp(key(), [], [gym]);
  assert.deepEqual([of(gym).paused, of(gym).nextDue, of(gym).late], [false, "2027-03-12", []]);
  purse.removeBill(key(), phone);
  assert.equal(purse.plan().bills, 2901, "one payment before payday, not three");
  purse.answerWorry(key(), gym, "pause");
  day("2027-04-20");
  purse.pauseBill(key(), gym, false);
  assert.deepEqual([of(gym).nextDue, of(gym).late], ["2027-05-12", []], "a second pause keeps what the first one left out");
});

test("a payday at the end of the month keeps its own day", () => {
  const { purse, clock } = newPurse({ payday: "2027-01-31" });
  clock.now = Date.parse("2027-01-31T09:00:00Z");
  assert.equal(purse.payQuestion()?.day, "2027-01-31");
  assert.equal(purse.flow().from, "2026-12-31");
  clock.now = Date.parse("2027-03-05T09:00:00Z");
  assert.equal(purse.payQuestion()?.day, "2027-02-28");
  assert.equal(purse.flow().from, "2027-01-31");
});
