/** A day is text such as "2026-12-29", on the user's own calendar. Counting is done on dates, never on hours. */

const DAY = 86_400_000;
const zones = new Map<string, Intl.DateTimeFormat>();
const at = (day: string) => Date.parse(day + "T00:00:00Z");
const text = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(at(v)) && text(at(v)) === v;

export const addDays = (day: string, n: number): string => text(at(day) + n * DAY);

export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / DAY);

/** The same date n months later. The 31st becomes the last day of a shorter month, counted from the first date every time. */
export function monthLater(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return text(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

function zone(name: string): Intl.DateTimeFormat {
  let z = zones.get(name);
  if (!z) {
    z = new Intl.DateTimeFormat("en-CA", { timeZone: name, year: "numeric", month: "2-digit", day: "2-digit" });
    zones.set(name, z);
  }
  return z;
}

export const localDay = (ms: number, timeZone: string): string => zone(timeZone).format(ms);

export function isZone(v: unknown): v is string {
  if (typeof v !== "string" || !v) return false;
  try {
    zone(v);
    return true;
  } catch {
    return false;
  }
}

const dayName = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), weekName = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
export const shortDay = (day: string): string => dayName.format(Date.parse(day + "T00:00:00Z"));

/** "today", "tomorrow", "on Friday" or "on Jan 8". */
export function when(day: string, today: string): string {
  const n = daysBetween(today, day);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n > 1 && n < 7 ? `on ${weekName.format(Date.parse(day + "T00:00:00Z"))}` : `on ${shortDay(day)}`;
}

/** "December 2026" for "2026-12". */
export const monthTitle = (month: string): string => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(Date.parse(`${month}-01T00:00:00Z`));
