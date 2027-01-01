import { addDays } from "./days.ts";
import { decimals } from "./money.ts";

/** Dana's made-up money for the demo, always counted from today. The amounts are dollars; other currencies get amounts of a similar worth. */
const WORTH: Record<string, number> = { NGN: 1000, JPY: 100, KES: 100, INR: 50, PKR: 200, GHS: 10, ZAR: 10, UGX: 3000, TZS: 2000, RWF: 1000, XOF: 500, XAF: 500, EGP: 40, BRL: 5, MXN: 15, PHP: 50, IDR: 10_000, VND: 20_000, KRW: 1000, CNY: 5 };

export function sample(today: string, currency: string) {
  const m = (dollars: number) => Math.round(dollars * (WORTH[currency] ?? 1) * 100) / 100, minor = (dollars: number) => Math.max(1, Math.round(m(dollars) * 10 ** decimals(currency))), day = (n: number) => addDays(today, n);
  const bill = (name: string, dollars: number, due: number, kind: "bill" | "sub") => ({ name, amount: minor(dollars), nextDue: day(due), kind });
  return {
    name: "Dana", balance: minor(1912), payday: day(17),
    bills: [bill("Rent", 900, 3, "bill"), bill("TV streaming", 17.99, 5, "sub"), bill("Phone", 45, 7, "bill"), bill("Electricity", 68, 10, "bill"), bill("Claude Pro", 20, 12, "sub"), bill("Gym", 29.01, 14, "sub")],
    /** What the TV streaming cost before it went up. */
    tvBefore: minor(15.49),
    goals: [{ name: "Emergency money", target: minor(1000), elsewhere: minor(490), aside: minor(150) }, { name: "Trip to see Mum", target: minor(450), elsewhere: minor(210), aside: 0 }, { name: "New laptop", target: minor(900), elsewhere: minor(185), aside: 0 }],
    trips: [{ name: "Saturday market", items: "Rice, oil, vegetables, soap", amount: minor(120) }, { name: "Bus fares", items: "Until payday", amount: minor(52) }],
    entries: [
      { ago: 14, name: "Salary", amount: minor(2600), income: true, pay: true }, { ago: 3, name: "Birthday present", amount: minor(25), category: "Gifts" },
      { ago: 1, name: "Taxi home", amount: minor(14), category: "Transport", cash: true }, { ago: 1, name: "Groceries", amount: minor(34.2), category: "Food" },
      // The pay month before, so that a monthly report has something to tell. It changes nothing in today's plan.
      { ago: 16, name: "Dinner with Ada", amount: minor(38.5), category: "Food" }, { ago: 18, name: "Cinema", amount: minor(14), category: "Fun" }, { ago: 20, name: "Market shopping", amount: minor(62.75), category: "Food" },
      { ago: 22, name: "Train ticket", amount: minor(21), category: "Transport" }, { ago: 24, name: "Pharmacy", amount: minor(17.4), category: "Health" }, { ago: 26, name: "Winter boots", amount: minor(74), category: "Clothes" },
      { ago: 28, name: "Bus pass", amount: minor(30), category: "Transport", cash: true },
    ],
    wants: [
      { ago: 5, name: "Speaker", amount: minor(65), said: "I want a speaker, mine sounds old", end: "keep" }, { ago: 2, name: "Winter jacket", amount: minor(80), said: "I want a winter jacket, there is a sale", end: "keep" },
    ] as const,
  };
}
