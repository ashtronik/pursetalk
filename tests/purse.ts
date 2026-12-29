import type { Bill, Entry, Goal, Money, Trip } from "../server/engine/types.ts";

let id = 1000;
export const entry = (e: Partial<Entry>): Entry => ({ id: id++, name: "Lunch", amount: 1000, day: "2026-12-29", bucket: "daily", category: "Food", cash: false, pay: false, billId: null, billDue: null, tripId: null, ...e });
export const bill = (b: Partial<Bill>): Bill => ({ id: id++, name: "Rent", amount: 90000, firstDue: "2027-01-01", kind: "bill", paused: false, worried: false, was: null, ...b });
export const goal = (g: Partial<Goal>): Goal => ({ id: id++, name: "Emergency money", target: 100000, elsewhere: 0, aside: 0, ...g });
export const trip = (t: Partial<Trip>): Trip => ({ id: id++, name: "Saturday market", items: "", amount: 12000, closed: false, ...t });

/** The made-up purse of the approved preview: 1,912.00 at the start of Dec 29, payday Jan 15. It must give 30.00 a day. */
export const sample = (more: Partial<Money> = {}): Money => ({
  today: "2026-12-29", payday: "2027-01-15", balance: { amount: 191200, day: "2026-12-29", afterEntry: 0 }, entries: [],
  bills: [
    bill({ name: "Rent", amount: 90000, firstDue: "2027-01-01" }), bill({ name: "TV streaming", amount: 1799, firstDue: "2027-01-03", kind: "sub", was: 1549 }),
    bill({ name: "Phone", amount: 4500, firstDue: "2027-01-05" }), bill({ name: "Electricity", amount: 6800, firstDue: "2027-01-08" }),
    bill({ name: "Claude Pro", amount: 2000, firstDue: "2027-01-10", kind: "sub" }), bill({ name: "Gym", amount: 2901, firstDue: "2027-01-12", kind: "sub", worried: true }),
  ],
  goals: [goal({ elsewhere: 49000, aside: 15000 })],
  trips: [trip({ amount: 12000 }), trip({ name: "Bus fares", amount: 5200 })],
  ...more,
});
