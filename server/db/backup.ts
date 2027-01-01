import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { together, type Db } from "./open.ts";

const KEEP = 3;
const OWNED = ["sessions", "messages", "files", "reports", "jobs", "done", "requests", "versions", "entries", "moves", "balances", "bills", "goals", "trips"];

/** Copies of the database, and the only way to delete a person, because a copy must never outlive them. */
export class Backups {
  private line: Promise<unknown> = Promise.resolve();
  private readonly db: Db;
  private readonly dir: string | null;
  private readonly clock: () => number;

  /** Without a folder there are no copies, only deletion. */
  constructor(db: Db, dir: string | null, clock: () => number = Date.now) {
    this.db = db;
    this.dir = dir;
    this.clock = clock;
    if (dir !== null) mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  /** Oldest first. */
  list(): string[] {
    const { dir } = this;
    return dir === null ? [] : readdirSync(dir).filter((f) => f.endsWith(".db")).sort().map((f) => join(dir, f));
  }

  make(): Promise<string> {
    return this.inTurn(() => this.copy());
  }

  /** Deletes people from the file, its log and every copy, then makes a fresh copy without them. `also` happens in the same step, just before. */
  forget(userIds: number[], also: () => void = () => undefined): Promise<string> {
    return this.inTurn(() => {
      if (this.dir !== null) for (const f of readdirSync(this.dir)) rmSync(join(this.dir, f), { force: true });
      together(this.db, () => {
        also();
        for (const id of userIds) {
          const run = (sql: string) => this.db.prepare(sql).run(id);
          run("UPDATE users SET leaving = 1 WHERE id = ?");
          for (const table of OWNED) run(`DELETE FROM ${table} WHERE user_id = ?`);
          run("DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE user_id = ?)");
          run("DELETE FROM accounts WHERE user_id = ?");
          run("DELETE FROM users WHERE id = ?");
        }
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
    if (this.dir === null) return "";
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
