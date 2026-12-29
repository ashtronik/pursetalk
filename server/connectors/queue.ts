import type { Db } from "../db/open.ts";

const MINUTE = 60_000, HOUR = 60 * MINUTE;

/** Work for outside services that must happen in the end, even if they are down now. It is kept in the database, so it survives a restart. */
export class Queue {
  private readonly db: Db;
  private readonly work: Record<string, (data: unknown) => Promise<void>>;
  private readonly clock: () => number;
  private line: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(db: Db, work: Record<string, (data: unknown) => Promise<void>>, clock: () => number = Date.now) {
    this.db = db;
    this.work = work;
    this.clock = clock;
  }

  /** `userId` ties the job to a person, so it goes when they go. Null is for clearing up after somebody who has left. */
  add(kind: string, data: unknown, userId: number | null): number {
    return Number(this.db.prepare("INSERT INTO jobs (user_id, created_at, kind, data, next_at) VALUES (?, ?, ?, ?, ?)").run(userId, this.clock(), kind, JSON.stringify(data), this.clock()).lastInsertRowid);
  }

  waiting = () => Number(this.db.prepare("SELECT count(*) AS n FROM jobs").get()!["n"]);

  done = (id: number) => this.db.prepare("SELECT 1 FROM jobs WHERE id = ?").get(id) === undefined;

  /**
   * Does everything that is due now, one pass after another. A pass that is already running may have started before the newest job,
   * so asking again always means a new pass. Jobs can run twice after a lost answer, so each kind of work has to allow that.
   */
  run(): Promise<void> {
    return (this.line = this.line.catch(() => undefined).then(() => this.all())); // one bad pass must not end all later ones
  }

  /** Before the database closes. Whatever is still under way stays in the queue and is done after the next start. */
  stop(): void {
    this.stopped = true;
  }

  private async all(): Promise<void> {
    if (this.stopped) return;
    const due = this.db.prepare("SELECT id, kind, data, tries FROM jobs WHERE next_at <= ? ORDER BY id LIMIT 100").all(this.clock()) as { id: number; kind: string; data: string; tries: number }[];
    for (const job of due) {
      try {
        const work = this.work[job.kind];
        if (!work) throw new Error("nobody knows how to do this");
        await work(JSON.parse(job.data));
        if (this.stopped) return;
        this.db.prepare("DELETE FROM jobs WHERE id = ?").run(job.id);
      } catch (e) {
        if (this.stopped) return;
        const wait = Math.min(HOUR, MINUTE * 2 ** job.tries / 2);
        this.db.prepare("UPDATE jobs SET tries = tries + 1, next_at = ? WHERE id = ?").run(this.clock() + wait, job.id);
        console.error(`Job ${job.kind} failed ${job.tries + 1} times, next try in ${Math.round(wait / 1000)} s: ${e instanceof Error ? e.message : "unknown"}`);
      }
    }
  }
}
