import assert from "node:assert/strict";
import { closeSync, openSync, readdirSync, readFileSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Backups } from "../server/db/backup.ts";
import { migrate, openDb } from "../server/db/open.ts";
import { MIGRATIONS } from "../server/db/migrations.ts";
import { Purse, Refused } from "../server/db/store.ts";
import { Clock, DAY, folder, key, samplePurse } from "./db.ts";

const bytes = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => ({ name: f.name, data: readFileSync(join(f.parentPath, f.name)) }));
const holding = (dir: string, what: string | Uint8Array) => bytes(dir).filter((f) => f.data.includes(what)).map((f) => f.name);

test("history can't be rewritten or deleted, even by a mistake in our own code", () => {
  const { db, purse } = samplePurse();
  purse.add(key(), [{ name: "Lunch", amount: 1150 }]);
  for (const table of ["entries", "versions", "moves", "balances"]) {
    assert.ok(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!["n"], `${table} has rows to protect`);
    assert.throws(() => db.exec(`UPDATE ${table} SET created_at = 1`), /history only grows/, table);
    assert.throws(() => db.exec(`DELETE FROM ${table}`), /history only grows/, table);
  }
});

test("the database itself refuses impossible money", () => {
  const { db, id, bills } = samplePurse(), rent = bills["Rent"]!;
  assert.throws(() => db.prepare("UPDATE bills SET amount = -1 WHERE id = ?").run(rent), /CHECK/);
  assert.throws(() => db.prepare("UPDATE bills SET amount = 10.5 WHERE id = ?").run(rent), /cannot store REAL/);
  assert.throws(() => db.prepare("UPDATE bills SET amount = 'ten' WHERE id = ?").run(rent), /cannot store TEXT/);
  assert.throws(() => db.prepare("UPDATE users SET wait_minutes = 7 WHERE id = ?").run(id), /CHECK/);
});

test("a changed database plan is applied once and keeps the data", (t) => {
  const file = join(folder(t), "purse.db"), db = openDb(file), { id } = samplePurse({}, db);
  migrate(db, [...MIGRATIONS, "ALTER TABLE users ADD COLUMN test TEXT"]);
  migrate(db, [...MIGRATIONS, "ALTER TABLE users ADD COLUMN test TEXT"]);
  assert.equal(new Purse(db, id, new Clock().read).plan().daily, 3000);
  assert.throws(() => migrate(db, MIGRATIONS), /newer version/, "an older program must not open it");
  const before = db.prepare("PRAGMA user_version").get();
  assert.throws(() => migrate(db, [...MIGRATIONS, "SELECT 1", "CREATE TABLE half (a); SELECT broken"]));
  assert.deepEqual(db.prepare("PRAGMA user_version").get(), before, "a broken step leaves nothing behind");
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'half'").get()!["n"], 0);
});

test("a backup can be restored, and only the newest ones are kept", async (t) => {
  const dir = folder(t), clock = new Clock(), db = openDb(join(dir, "purse.db")), { purse, id } = samplePurse({}, db, clock), backups = new Backups(db, join(dir, "backups"), clock.read);
  const files: string[] = [];
  for (let n = 0; n < 5; n++, clock.now += DAY) {
    purse.add(key(), [{ name: `Lunch ${n}`, amount: 100 }]);
    files.push(await backups.make());
  }
  assert.deepEqual(backups.list(), files.slice(-3));
  assert.ok(files.slice(-3).every((f) => statSync(f).mode.toString(8).endsWith("600")), "only the app can read them");
  const back = new Purse(openDb(files[4]!), id, clock.read);
  assert.deepEqual(back.everything(), purse.everything());
  assert.equal(back.history().length, 5);
});

test("a damaged file is noticed at the start, and the last backup opens", async (t) => {
  const dir = folder(t), file = join(dir, "purse.db"), db = openDb(file), { id, purse } = samplePurse({}, db);
  for (let n = 0; n < 200; n++) purse.add(key(), [{ name: `Lunch ${n}`, amount: 1 }]);
  const backup = await new Backups(db, join(dir, "backups"), new Clock().read).make();
  db.close();
  const f = openSync(file, "r+");
  for (let at = 4096 * 3; at < statSync(file).size; at += 4096) writeSync(f, Buffer.alloc(600, 0xab), 0, 600, at);
  closeSync(f);
  assert.throws(() => openDb(file), /damaged|malformed/);
  assert.equal(new Purse(openDb(backup), id, new Clock().read).history().length, 200);
});

test("damage in a corner that nothing reads at the start is noticed too", (t) => {
  const dir = folder(t), file = join(dir, "purse.db"), db = openDb(file), { purse } = samplePurse({}, db);
  for (let n = 0; n < 200; n++) purse.add(key(), [{ name: `Lunch ${n}`, amount: 1 }]);
  db.close();
  const page = Math.floor(readFileSync(file).indexOf("Lunch 150") / 4096) * 4096, f = openSync(file, "r+");
  assert.ok(page > 0);
  writeSync(f, Buffer.alloc(8, 0xff), 0, 8, page);
  closeSync(f);
  assert.throws(() => openDb(file), /damaged/);
});

test("delete my data leaves nothing on the disk: not in the file, its log or any backup", async (t) => {
  const dir = folder(t), clock = new Clock(), db = openDb(join(dir, "purse.db")), backups = new Backups(db, join(dir, "backups"), clock.read);
  const a = samplePurse({}, db, clock), b = samplePurse({}, db, clock);
  a.purse.add(key(), [{ name: "ZEBRA-CLINIC", amount: 1150 }]);
  a.purse.answer(key(), a.purse.ask(key(), { name: "Ring", amount: 9000, said: "GIRAFFE-WORDS" }).id, "urgent", { reason: "PANDA-REASON" });
  await backups.make();
  const secret = db.prepare("SELECT file_key FROM users WHERE id = ?").get(a.id)!["file_key"] as Uint8Array, marks = ["ZEBRA-CLINIC", "GIRAFFE-WORDS", "PANDA-REASON", secret];
  assert.equal(secret.length, 32);
  for (const m of marks) assert.ok(holding(dir, m).length >= 2, "before: in the file and in the backup, so this search can find it");
  const kept = JSON.stringify(b.purse.everything());
  await backups.forget([a.id]);
  for (const m of marks) assert.deepEqual(holding(dir, m), [], `still on the disk: ${typeof m === "string" ? m : "the file key"}`);
  assert.throws(() => a.purse.plan(), (e: unknown) => e instanceof Refused && e.code === "not-found");
  assert.equal(JSON.stringify(b.purse.everything()), kept, "nobody else is touched");
  assert.equal(backups.list().length, 1);
  assert.equal(new Purse(openDb(backups.list()[0]!), b.id, clock.read).plan().daily, b.purse.plan().daily);
  for (const table of ["entries", "versions", "bills", "goals", "moves", "trips", "requests", "balances", "done"]) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).get(a.id)!["n"], 0, table);
});

test("deleting during a backup doesn't leave a copy behind", async (t) => {
  const dir = folder(t), clock = new Clock(), db = openDb(join(dir, "purse.db")), backups = new Backups(db, join(dir, "backups"), clock.read), { id, purse } = samplePurse({}, db, clock);
  purse.add(key(), Array.from({ length: 50 }, (_, n) => ({ name: `OTTER ${n}`, amount: 1 })));
  await Promise.all([backups.make(), backups.make(), backups.forget([id])]);
  assert.deepEqual(holding(dir, "OTTER"), []);
});
