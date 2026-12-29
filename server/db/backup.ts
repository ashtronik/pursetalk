import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { together, type Db } from "./open.ts";

const KEEP = 3;
const OWNED = ["sessions", "messages", "files", "jobs", "done", "requests", "versions", "entries", "moves", "balances", "bills", "goals", "trips"];

/** Copies of the database, and the only way to delete a person, because a copy must never outlive them. */
export class Backups {
  private line: Promise<unknown> = Promise.resolve();
  private readonly db: Db;
  private readonly dir: string;
  private readonly clock: () => number;

  constructor(db: Db, dir: string, clock: () => number = Date.now) {
    this.db = db;
    this.dir = dir;
    this.clock = clock;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  /** Oldest first. */
  list(): string[] {
    return readdirSync(this.dir).filter((f) => f.endsWith(".db")).sort().map((f) => join(this.dir, f));
  }

  make(): Promise<string> {
    return this.inTurn(() => this.copy());
  }

  /** Deletes a person from the file, its log and every copy, then makes a fresh copy without them. */
  forget(userId: number): Promise<string> {
    return this.inTurn(() => {
      for (const f of readdirSync(this.dir)) rmSync(join(this.dir, f), { force: true });
      together(this.db, () => {
        this.db.prepare("UPDATE users SET leaving = 1 WHERE id = ?").run(userId);
        for (const table of OWNED) this.db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
        this.db.prepare("DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE user_id = ?)").run(userId);
        this.db.prepare("DELETE FROM accounts WHERE user_id = ?").run(userId);
        this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
      });
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      return this.copy();
    });
  }

  /** One at a time: a copy that is still being written can't slip past a deletion. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.line.then(work);
    this.line = mine.catch(() => undefined);
    return mine;
  }

  /** Writes under another name first, so a half-written copy is never mistaken for a good one. */
  private async copy(): Promise<string> {
    const last = this.list().at(-1), n = last ? Number(/-(\d+)\.db$/.exec(last)?.[1]) + 1 : 1;
    const stamp = new Date(this.clock()).toISOString().slice(0, 19).replaceAll(":", "");
    const file = join(this.dir, `purse-${stamp}-${String(n).padStart(6, "0")}.db`), draft = file + ".part";
    await backup(this.db, draft);
    chmodSync(draft, 0o600);
    const check = new DatabaseSync(draft, { readOnly: true });
    try {
      if (check.prepare("PRAGMA quick_check(1)").get()?.["quick_check"] !== "ok") throw new Error("The backup can't be read back.");
    } finally {
      check.close();
    }
    renameSync(draft, file);
    for (const old of this.list().slice(0, -KEEP)) rmSync(old, { force: true });
    return file;
  }
}
