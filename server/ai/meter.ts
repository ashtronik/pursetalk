import type { Db } from "../db/open.ts";

/** Counts uses against a daily limit, in the database, so a restart doesn't give anybody a fresh day. */
export class Meter {
  private readonly db: Db;
  private readonly clock: () => number;
  constructor(db: Db, clock: () => number = Date.now) {
    this.db = db;
    this.clock = clock;
  }

  /** Counts one use and says yes, or says no and counts nothing. */
  take(day: string, what: string, limit: number): boolean {
    return limit > 0 && this.db.prepare("INSERT INTO uses (day, what, n) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n").get(day, what, limit) !== undefined;
  }

  /** Nothing came of it, so it doesn't count. */
  giveBack(day: string, what: string): void {
    this.db.prepare("UPDATE uses SET n = max(0, n - 1) WHERE day = ? AND what = ?").run(day, what);
  }

  used = (day: string, what: string): number => Number(this.db.prepare("SELECT n FROM uses WHERE day = ? AND what = ?").get(day, what)?.["n"] ?? 0);

  /** Old counts are of no use to anybody. */
  clear(): void {
    this.db.prepare("DELETE FROM uses WHERE day < ?").run(new Date(this.clock() - 3 * 86_400_000).toISOString().slice(0, 10));
  }
}

/** Counts tries from one address for a while, in memory only: addresses of visitors are never saved. */
export class Rate {
  private readonly seen = new Map<string, number[]>();
  private readonly most: number;
  private readonly time: number;
  private readonly clock: () => number;
  constructor(most: number, time: number, clock: () => number) {
    this.most = most;
    this.time = time;
    this.clock = clock;
  }

  ok(who: string): boolean {
    const now = this.clock(), last = (this.seen.get(who) ?? []).filter((t) => t > now - this.time);
    if (this.seen.size > 10_000) this.seen.clear();
    this.seen.set(who, last.length < this.most ? [...last, now] : last);
    return last.length < this.most;
  }
}
