import type { Bill } from "../engine/types.ts";

/** Every subscription with what it costs in a year, and what a price rise adds. Paused ones are listed but not counted. */
export function checkup<B extends Pick<Bill, "kind" | "amount" | "was" | "paused">>(bills: B[]) {
  const rows = bills.filter((b) => b.kind === "sub").map((b) => ({ ...b, year: b.amount * 12, more: b.was === null ? 0 : Math.max(0, b.amount - b.was) * 12 }));
  const on = rows.filter((b) => !b.paused), month = on.reduce((n, b) => n + b.amount, 0);
  return { rows, active: on.length, month, year: month * 12 };
}
