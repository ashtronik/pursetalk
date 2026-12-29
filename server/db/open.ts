import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "./migrations.ts";

export type Db = DatabaseSync;

/**
 * Everything inside happens, or nothing does. The lock is taken at the start, so two programs can't both read first.
 * Inside another one it is a smaller step: if it fails and the outer one goes on, only its own changes are undone.
 */
export function together<T>(db: Db, work: () => T): T {
  const [start, keep, undo] = db.isTransaction ? ["SAVEPOINT step", "RELEASE step", "ROLLBACK TO step; RELEASE step"] : ["BEGIN IMMEDIATE", "COMMIT", "ROLLBACK"];
  db.exec(start);
  try {
    const result = work();
    db.exec(keep);
    return result;
  } catch (e) {
    if (db.isTransaction) db.exec(undo);
    throw e;
  }
}

export function migrate(db: Db, steps: readonly string[] = MIGRATIONS): void {
  together(db, () => {
    const at = Number(db.prepare("PRAGMA user_version").get()?.["user_version"]);
    if (at > steps.length) throw new Error(`This data was saved by a newer version (${at}, this program knows ${steps.length}).`);
    for (const step of steps.slice(at)) db.exec(step);
    db.exec(`PRAGMA user_version = ${steps.length}`);
  });
}

/** Opens the file, refuses a damaged one, and brings it up to date. */
export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  try {
    // FULL: a saved entry survives a power cut. secure_delete: deleted data is overwritten, not only forgotten.
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA trusted_schema = OFF");
    const health = db.prepare("PRAGMA quick_check(1)").get()?.["quick_check"];
    if (health !== "ok") throw new Error(`The database is damaged: ${String(health)}`);
    migrate(db);
    if (path !== ":memory:") chmodSync(path, 0o600);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
