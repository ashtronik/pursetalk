/**
 * Proves that the tests can fail. It switches off one money or safety rule at a time in a copy of the code and runs the
 * tests: at least one has to notice. A copy with nothing changed runs first and has to pass.
 *   npm run break            every rule
 *   npm run break -- payday  only the ones with "payday" in their name
 */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUTBOX = "web/src/api.ts", WORDS = "web/src/words.ts", PLAN = "server/engine/plan.ts", REQUEST = "server/engine/request.ts", STORE = "server/db/store.ts", OPEN = "server/db/open.ts", STEPS = "server/db/migrations.ts", BACKUP = "server/db/backup.ts", HTTP = "server/connectors/http.ts", VOICE = "server/connectors/deepgram.ts", LOCK = "server/connectors/lock.ts", QUEUE = "server/connectors/queue.ts", NOTE = "server/ai/note.ts", CHAIN = "server/ai/chain.ts", TALK = "server/ai/talk.ts", APP = "server/app.ts", PEOPLE = "server/people.ts", PICTURES = "server/routes/pictures.ts", MONEY = "shared/money.ts", DAYS = "shared/days.ts";

/** What is switched off, in which file, the exact code, and what replaces it. */
const RULES: [string, string, string, string][] = [
  ["money: too many decimals are refused", MONEY, "|| cents.length > d", ""],
  ["money: the largest amount", MONEY, "&& minor <= LARGEST_MAJOR * 10 ** d", ""],
  ["money: large amounts keep every digit", MONEY, "format(text as `${number}`)", "format(Number(Number(text).toPrecision(12)))"],
  ["money: never turns into zero", MONEY, "Math.max(1, Math.round(", "Math.max(0, Math.round("],
  ["days: the 31st in short months", DAYS, "Math.min(d, last)", "d"],
  ["days: the user's own time zone", DAYS, "timeZone: name,", 'timeZone: "UTC",'],
  ["plan: bills are kept first", PLAN, "start - bills - savings", "start - savings"],
  ["plan: savings are kept", PLAN, "- bills - savings - plans", "- bills - plans"],
  ["plan: trips are kept", PLAN, "- savings - plans, daily", "- savings, daily"],
  ["plan: never a negative daily amount", PLAN, "Math.max(0, Math.floor(safe / days))", "Math.floor(safe / days)"],
  ["plan: rounded down, never up", PLAN, "Math.floor(safe / days)", "Math.ceil(safe / days)"],
  ["plan: only today's spending counts today", PLAN, '&& e.day === m.today', ""],
  ["plan: extras don't count against today", PLAN, 'e.bucket === "daily" && e.day', 'e.bucket !== "income" && e.day'],
  ["plan: entries from before the balance", PLAN, "&& e.day >= m.balance.day", ""],
  ["plan: entries written before the balance", PLAN, "e.id > m.balance.afterEntry && ", ""],
  ["plan: dates during a pause are never owed", PLAN, "if (since && due >= since && due < today && !paid.has(due)) skips.push(due);\n    else if", "if"],
  ["plan: what was late before a pause is still owed", PLAN, "due >= since && due < today", "due < today"],
  ["plan: a finished pause is remembered", PLAN, "for (const d of bill.skips ?? []) paid.add(d);", ""],
  ["plan: payday keeps the 31st after a short month", PLAN, "return monthLater(given, at - n);", "return monthLater(payday, -n);"],
  ["store: a bill paid in the meantime isn't paid again", "server/routes/act.ts", "if (p.paidSince(c.billId, asked.at))", "if (false)"],
  ["limits: one address can't use all the listening", APP, "heard.ok(address(c)) && ", ""],
  ["words: no undo across currencies", WORDS, "was.currency !== now.currency ? null : ", ""],
  ["plan: paused bills are not counted", PLAN, "bill.paused ? 0 : ", ""],
  ["plan: late bills stay owed", PLAN, "inPlan = due < payday", "inPlan = due < payday && due >= today"],
  ["plan: bills after payday are not counted", PLAN, "inPlan = due < payday", "inPlan = due <= payday"],
  ["plan: paid bills are not counted", PLAN, "if (!paid.has(due))", "if (!paid.has(due) || !next)"],
  ["plan: a payment belongs to its own bill", PLAN, "e.billId === bill.id", "e.billId !== null"],
  ["plan: trip spending uses the trip's money", PLAN, "t.amount - sum(", "t.amount - 0 * sum("],
  ["plan: a trip over budget", PLAN, "Math.max(0, t.amount", "Math.max(-1e9, t.amount"],
  ["plan: closed trips give money back", PLAN, "t.closed ? 0 : ", ""],
  ["payday: moves to the next month", PLAN, "<= m.today) n++", "< m.today) n++"],
  ["payday: early pay moves the plan", PLAN, "if (paidFor(payday))", "if (false)"],
  ["payday: only recent pay counts", PLAN, "e.day >= addDays(day, -EARLY_PAY) && ", ""],
  ["payday: asks when pay is missing", PLAN, "askPayday: n > 0 &&", "askPayday: n < 0 &&"],
  ["plan: free money leaves today's spending out", PLAN, "p.safe - p.spentToday)", "p.safe)"],
  ["want: fits only inside today", REQUEST, "amount <= p.left", "amount <= p.daily"],
  ["want: trips before savings before bills", REQUEST, "Math.min(amount, p.plans), savings", "0, savings"],
  ["want: an old shortfall isn't blamed on it", REQUEST, "after.plans - before.plans", "after.plans"],
  ["want: a tiny part isn't offered", REQUEST, "p.left >= unit", "p.left > 0"],
  ["wait: Take it before the end", REQUEST, "now.now < r.endsAt", "false"],
  ["wait: the exact last moment", REQUEST, "now.now < r.endsAt", "now.now <= r.endsAt"],
  ["want: decided once", REQUEST, 'if (r.status !== "open" && r.status !== "waiting")', "if (false)"],
  ["want: urgent always works", REQUEST, 'if (action === "urgent")', 'if (action === "urgent" && r.status === "open")'],
  ["want: taking needs to fit", REQUEST, "now.fits ?", "true ?"],
  ["store: the same tap counts once", STORE, "      if (before) {", "      if (before && !key) {"],
  ["store: a key can't be used for something else", STORE, "if (!print.equals(before[\"what\"] as Uint8Array))", "if (false)"],
  ["store: rows belong to one person, reading", STORE, 'const found = this.row("SELECT * FROM requests WHERE user_id = :me AND id', 'const found = this.row("SELECT * FROM requests WHERE (user_id = :me OR 1) AND id'],
  ["store: rows belong to one person, a want", STORE, 'this.found(this.row("SELECT * FROM requests WHERE user_id = :me AND', 'this.found(this.row("SELECT * FROM requests WHERE (user_id = :me OR 1) AND'],
  ["store: rows belong to one person, changing", STORE, "SELECT id FROM ${table} WHERE user_id = :me AND id = ? AND deleted_at IS NULL", "SELECT id FROM ${table} WHERE (user_id = :me OR 1) AND id = ? AND deleted_at IS NULL"],
  ["store: rows belong to one person, putting back", STORE, "SELECT id FROM ${table} WHERE user_id = :me AND id = ?`, id) ?? undefined);\n      this.run", "SELECT id FROM ${table} WHERE (user_id = :me OR 1) AND id = ?`, id) ?? undefined);\n      this.run"],
  ["store: whole amounts only", STORE, "!Number.isSafeInteger(value) || ", ""],
  ["store: no entries in the future", STORE, "|| day > m.today", ""],
  ["store: savings stop at what is free", STORE, "const most = amount > 0 ? free(this.plan()) : g.aside;", "const most = amount > 0 ? Infinity : g.aside;"],
  ["store: savings can't be taken twice", STORE, "const most = amount > 0 ? free(this.plan()) : g.aside;", "const most = amount > 0 ? free(this.plan()) : Infinity;"],
  ["store: a part can't be more than is left", STORE, "part > plan.left || ", ""],
  ["store: one wait at a time", STORE, 'if (this.waiting()) throw new Refused("one-wait");', ""],
  ["store: a new want closes the old one", STORE, "SET status = 'dropped', decided_at = ? WHERE user_id = :me AND status = 'open'", "SET status = 'dropped', decided_at = ? WHERE user_id = :me AND status = 'none'"],
  ["store: urgent asks why", STORE, 'words(with_.reason, 140, "The reason")', '(with_.reason ?? "")'],
  ["store: deleted entries leave the plan", STORE, "entries: history.filter((e) => !e.deleted)", "entries: history"],
  ["store: a deleted entry can't be edited", STORE, 'if (old.deleted) throw new Refused("deleted");', ""],
  ["store: a payment put back covers the next month", STORE, "taken ? { ...old, billDue", "taken && !old ? { ...old, billDue"],
  ["store: the 31st survives a price change", STORE, "keepsDate ? old.firstDue : nextDue", "nextDue"],
  ["store: price rises are remembered", STORE, "amount > old.amount ? old.amount", "amount < old.amount ? old.amount"],
  ["store: a trip can't cost less than was written down", STORE, 'if (rest < 0) throw new Refused("too-little");', ""],
  ["store: a trip only adds the difference", STORE, "currency, 0) - t.spent;", "currency, 0);"],
  ["store: kept money is counted by month", STORE, '&& localDay(r.decidedAt!, zone).startsWith(month)', ""],
  ["store: the demo waits 20 seconds", STORE, "user.demo && user.waitMinutes ? DEMO_WAIT : ", ""],
  ["store: the note is all or nothing", OPEN, "if (db.isTransaction) db.exec(undo);", 'if (db.isTransaction) db.exec("COMMIT");'],
  ["store: the lock is taken first", OPEN, "BEGIN IMMEDIATE", "BEGIN DEFERRED"],
  ["file: damage is noticed", OPEN, 'if (health !== "ok")', "if (false)"],
  ["file: an older program refuses newer data", OPEN, "if (at > steps.length)", "if (false)"],
  ["file: deleted data is overwritten", OPEN, "PRAGMA secure_delete = ON", "PRAGMA secure_delete = OFF"],
  ["file: links between people are refused", OPEN, "PRAGMA foreign_keys = ON", "PRAGMA foreign_keys = OFF"],
  ["file: history can't be changed", STEPS, "${table}_no_change BEFORE UPDATE ON ${table} BEGIN", "${table}_no_change BEFORE UPDATE ON ${table} WHEN 0 BEGIN"],
  ["file: history can't be deleted", STEPS, "WHERE id = OLD.user_id) IS NOT 1", "WHERE id = OLD.user_id) IS 5"],
  ["backup: old copies go when a person leaves", BACKUP, "      if (this.dir !== null) for (const f of readdirSync(this.dir)) rmSync(join(this.dir, f), { force: true });\n", ""],
  ["backup: the log is emptied when a person leaves", BACKUP, '      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");\n', ""],
  ["backup: only the newest are kept", BACKUP, "slice(0, -KEEP)", "slice(0, 0)"],
  ["backup: only the app can read them", BACKUP, "    chmodSync(draft, 0o600);\n", "    chmodSync(draft, 0o644);\n"],
  ["backup: copies wait for a deletion", BACKUP, "this.line.then(work)", "work()"],
  ["services: a refusal isn't asked again", HTTP, '(e.kind !== "busy" && e.kind !== "offline")', "false"],
  ["services: a time limit for the whole answer", HTTP, "{ ...init, signal }", "init"],
  ["services: an answer that is too large", HTTP, "if (size > most)", "if (false)"],
  ["services: faults keep private words out", HTTP, "super(`${service}: ${kind}", "super(`${body}${service}: ${kind}"],
  ["voice: a clip that lost its end", VOICE, "bytes.length / SECOND >= text.length / FASTEST", "true"],
  ["memory: one space for each person", "server/connectors/pinecone.ts", "/^[a-z0-9-]{1,64}$/.test(space)", "true"],
  ["box: a repeated upload is one file", "server/connectors/box.ts", "|| e.status !== 409", "|| e.status !== 418"],
  ["files: tied to their own place", LOCK, "iv).setAAD(Buffer.from(name))", 'iv).setAAD(Buffer.from("x"))'],
  ["sign-in: an outage is not a sign-out", "server/connectors/workos.ts", 'e.kind === "refused") return null', "true) return null"],
  ["queue: waits longer each time", QUEUE, "MINUTE * 2 ** job.tries / 2", "MINUTE / 2"],
  ["queue: a failed job is kept", QUEUE, "UPDATE jobs SET tries = tries + 1, next_at = ? WHERE id = ?", "DELETE FROM jobs WHERE ? AND id = ?"],
  ["store: a smaller step undoes only itself", OPEN, "ROLLBACK TO step; RELEASE step", "RELEASE step"],
  ["ai: an amount has to be one that was said", NOTE, "else if (same(v, amount)) return", "else return"],
  ["ai: a number counts once", NOTE, "numbers.filter((n) => !used.has(n)), same", "numbers, same"],
  ["ai: sums need the words for them", NOTE, "EACH.test(said) && Number", "Number"],
  ["ai: only counts that were said", NOTE, "return how !== undefined;", "return true;"],
  ["ai: money that wasn't used is mentioned", NOTE, "if (!used.has(n) && looksLikeMoney", "if (false && looksLikeMoney"],
  ["ai: another currency is asked about", NOTE, "if (otherMoney(said, traced.from, k.currency))", "if (false)"],
  ["ai: nothing from the future", NOTE, "else if (past && day > k.today)", "else if (false)"],
  ["ai: a day has to be said", NOTE, "if (!SAID_DAY.test(said)) return today;", ""],
  ["ai: weekdays are counted by the code", NOTE, "&& weekday(day) !== days[0])", "&& false)"],
  ["ai: a new bill needs its date", NOTE, 'if (kind === "bill_new" && (', 'if (false && ('],
  ["ai: a close bill name is a guess", NOTE, "sure: has(said, bill.name)", "sure: true"],
  ["ai: a guess waits for a yes", TALK, 'if (["spent", "income", "pay"].includes(i.kind) || (i.kind === "bill_paid" && i.sure))', 'if (["spent", "income", "pay", "bill_paid"].includes(i.kind))'],
  ["ai: long numbers are hidden", "server/ai/numbers.ts", '\\d{8,}/g, "(number hidden)")', '\\d{99,}/g, "(number hidden)")'],
  ["ai: the same tap is answered once", TALK, "if (before) return before;", ""],
  ["ai: two taps at the same moment", TALK, "let turn = this.busy.get(id);", "let turn = undefined as Promise<Message> | undefined;"],
  ["ai: the memory being down is no fault", TALK, "      return [];\n    }\n  }", "      throw e;\n    }\n  }"],
  ["ai: a refusal doesn't stop the rest", TALK, "if (!(e instanceof Refused)) throw e;", "throw e;"],
  ["ai: Google only where it is allowed", CHAIN, "!(withoutGoogle && p.google)", "true"],
  ["ai: the daily limit", "server/ai/meter.ts", "WHERE n < ? RETURNING", "WHERE ? RETURNING"],
  ["ai: the limit per minute", CHAIN, "last.length >= p.perMinute || ", ""],
  ["ai: a receipt in another currency", "server/ai/receipt.ts", "isCurrency(code) && code !== currency ? code : null", "null"],
  ["sign-in: only the browser that started", PEOPLE, "if (!same || !login", "if (!login"],
  ["sign-in: works once", PEOPLE, "DELETE FROM logins WHERE state = ? RETURNING created_at, verifier", "SELECT created_at, verifier FROM logins WHERE state = ?"],
  ["sign-in: in time", PEOPLE, " || this.clock() - login.created_at > LOGIN_LIFE", ""],
  ["sign-in: the token is not stored as it is", PEOPLE, 'createHash("sha256").update(token).digest()', "Buffer.from(token)"],
  ["sign-in: asked again after an hour", PEOPLE, "> ASK_AGAIN &&", "> 1e15 &&"],
  ["sign-in: an outage signs nobody out", PEOPLE, "return this.clock() - checked < WITHOUT_ANSWER;", "return false;"],
  ["sign-in: an outage doesn't last for ever", PEOPLE, "return this.clock() - checked < WITHOUT_ANSWER;", "return true;"],
  ["sign-in: tabs share one question", PEOPLE, "let asked = this.asking.get(id);", "let asked = undefined as Promise<boolean> | undefined;"],
  ["sign-in: one purse for each person", PEOPLE, 'if (typeof there === "number") return there;', ""],
  ["sign-out: ends the session", PEOPLE, "    this.close(s.token);\n    return s.workosSession", "    return s.workosSession"],
  ["demo: over after a day", PEOPLE, "> DEMO_LIFE ? null", "> 1e15 ? null"],
  ["demo: cleared after a day", PEOPLE, "if (old.length) await this.backups", "if (old.length > 1e9) await this.backups"],
  ["demo: only samples", APP, "if (u.demo) throw new No(403", "if (u.demo && !u.demo) throw new No(403"],
  ["delete: what is down is finished later", PEOPLE, 'jobs.push(this.queue.add("forget-sign-in"', 'if (!this.workos.ready) jobs.push(this.queue.add("forget-sign-in"'],
  ["delete: the memory too", PEOPLE, 'jobs.push(this.queue.add("forget-memory"', 'if (!this.workos.ready) jobs.push(this.queue.add("forget-memory"'],
  ["delete: has to be confirmed", APP, '["confirm"] !== "DELETE"', '["confirm"] === undefined'],
  ["web: other sites are refused", APP, "if (!from || !URL.canParse(from)", "if (false && !URL.canParse(from!)"],
  ["web: the cookie is out of reach for scripts", APP, "httpOnly: true", "httpOnly: false"],
  ["web: nothing is kept by the browser", APP, 'app.use("/api/*", async (c: Context, next) => {\n    c.header("Cache-Control", "no-store");', 'app.use("/api/*", async (c: Context, next) => {'],
  ["limits: messages of a visitor", APP, "|| !meter.take(...talkKey(p), limit)", "|| !meter.take(...talkKey(p), 1e9)"],
  ["limits: a failed message is given back", TALK, "      giveBack();\n", ""],
  ["limits: demos from one address", APP, "if (!demos.ok(address(c))) throw tooMany();", ""],
  ["limits: speech for one address", APP, "clips.ok(address(c)) && ", ""],
  ["limits: taps in a day", APP, "p.user().demo ? TAPS.demo : TAPS.member))", "1e9))"],
  ["limits: sample readings", APP, "if (!known && u.demo && !talks.ok(address(c))) throw tooMany();", ""],
  ["regions: the country", "server/ai/region.ts", "CLOSED.has(country)", "false"],
  ["regions: the time zone", "server/ai/region.ts", "|| !OPEN.has(zone)", ""],
  ["regions: unknown is closed", "server/ai/region.ts", "!isCountry(country) || ", ""],
  ["voice: heard once for each tap", APP, "if (p.reply(key)) return c.json(state(p, s, meter));\n    if (meter.used", "if (meter.used"],
  ["voice: not too long", APP, "if (seconds > LONGEST)", "if (seconds > 1e9)"],
  ["voice: only sound", APP, "if (!SOUNDS.test(type))", "if (false)"],
  ["voice: spoken once", "server/routes/voice.ts", "this.clips.set(text, clip);", ""],
  ["receipts: the bytes decide", PICTURES, 'text.startsWith("%PDF-") ? "application/pdf" : null', '"application/pdf"'],
  ["receipts: only the owner's picture", PICTURES, "d.userId === userId && this.clock()", "this.clock()"],
  ["receipts: locked before Box", STORE, "lock(this.fileKey(), name, picture.bytes)", "Buffer.from(picture.bytes)"],
  ["receipts: only the owner opens one", STORE, "SELECT * FROM files WHERE user_id = :me AND entry_id = ?", "SELECT * FROM files WHERE :me AND entry_id = ?"],
  ["receipts: a PDF is only downloaded", APP, 'f.type === "application/pdf" ?', "f.type === undefined ?"],
  ["receipts: a file has no rights", APP, `contentSecurityPolicy: { defaultSrc: ["'none'"], sandbox: [] }`, "contentSecurityPolicy: {}"],
  ["ai: a slow AI doesn't hold everybody up", CHAIN, ">= PLENTY || wait <= 0) next();", ">= 1e9 && wait <= 0) next();"],
  ["ai: the backup joins when it takes too long", CHAIN, ">= PLENTY || wait <= 0) next();", ">= PLENTY) next();"],
  ["ai: a wish is not bought yet", NOTE, "&& GONE.test(said) && !WISH.test(said))", "&& false)"],
  ["ai: AIs with few calls are saved", CHAIN, "const PLENTY = 400;", "const PLENTY = 1;"],
  ["ai: a trip is money for later", NOTE, 'kind = "spent";\n    if (kind === "income"', 'kind = "trip";\n    if (kind === "income"'],
  ["ai: regular pay moves the plan", NOTE, '&& PAID.test(said)) kind = "pay";', '&& PAID.test(said)) kind = "income";'],
  ["ai: a purchase at the place of a trip", NOTE, "alone && near.length === 1 ? near[0] : undefined", "undefined"],
  ["ai: only when it is clear which purchase", NOTE, "alone && near.length === 1", "near.length === 1"],
  ["ai: 2 loaves for 5 is 5", NOTE, "return { value: v, from }; // ", "return { value: v * 2, from }; // "],
  ["flow: only since the last payday", PLAN, "m.entries.filter((e) => e.day >= from)", "m.entries.filter(() => true)"],
  ["flow: income is not spending", PLAN, 'if (e.bucket !== "income") by.set', "by.set"],
  ["payday: \"not yet\" only lasts the day", STORE, "this.user().payLater === this.today()", 'this.user().payLater !== ""'],
  ["screen: a paid bill in the what-if", WORDS, "bucket: \"bill\", billId: b.id", "bucket: \"daily\", billId: b.id"],
  ["screen: pay in the what-if", WORDS, 'bucket: "income", pay: true', 'bucket: "income"'],
  ["screen: a new balance in the what-if", WORDS, "amount: change.balance, day: s.today", "amount: s.plan.balance, day: s.today"],
  ["screen: deleted lines in a day's total", WORDS, "list.filter((e) => !e.deleted), out", "list, out"],
  ["screen: the rest of the categories", WORDS, "list.slice(2).reduce", "list.slice(3).reduce"],
  ["offline: one sending at a time", OUTBOX, "(flushing ??= flush()", "(flushing = flush()"],
  ["offline: only what was sent is taken off", OUTBOX, "w.body.key !== body.key", "false"],
  ["extras: a year is twelve months", "server/extras/checkup.ts", "month * 12", "month * 10"],
  ["extras: paused ones are not in the total", "server/extras/checkup.ts", "rows.filter((b) => !b.paused)", "rows"],
  ["extras: what a price rise adds", "server/extras/checkup.ts", "(0, b.amount - b.was) * 12", "(0, b.amount - b.was)"],
  ["extras: the forecast of a pause", WORDS, 'change.paused && b.kind === "sub"', 'change.paused && b.kind === "bill"'],
  ["extras: cancel before the next payment", WORDS, "b.nextDue > today ? `Cancel", "b.nextDue >= today ? `Cancel"],
  ["extras: a check-up is only for subscriptions", STORE, 'if (this.bill(id).kind !== "sub")', "if (false)"],
  ["extras: keep and pause at once", STORE, "if (new Set([...pause, ...keep]).size !== pause.length + keep.length)", "if (false)"],
  ["extras: a report holds its own month", "server/extras/report.ts", "e.day.startsWith(`${month}-`)", "e.day >= month"],
  ["extras: bills are counted once", "server/extras/report.ts", 'e.bucket === "bill" || e.category === "Bills"', 'e.bucket === "bill"'],
  ["extras: early in a month, the finished one", "server/extras/report.ts", "<= 10", "<= 0"],
  ["extras: typed words are harmless", "server/extras/report.ts", "<td>${safe(e.name)}", "<td>${e.name}"],
  ["extras: a report may do nothing else", "server/extras/report.ts", `sandbox: ["allow-scripts", "allow-modals"]`, `sandbox: ["allow-scripts", "allow-modals", "allow-same-origin"]`],
  ["extras: a report's key is its own", STORE, 'hkdfSync("sha256", this.fileKey(), salt,', 'hkdfSync("sha256", this.fileKey(), new Uint8Array(0),'],
  ["extras: a report's key is the person's", STORE, 'hkdfSync("sha256", this.fileKey(), salt,', 'hkdfSync("sha256", new Uint8Array(32), salt,'],
  ["extras: nothing new, nothing sent", STORE, "if (saved) return { name: null };", ""],
  ["extras: reports belong to one person", STORE, "SELECT * FROM reports WHERE user_id = :me AND month", "SELECT * FROM reports WHERE (user_id = :me OR 1) AND month"],
  ["extras: reports go with the person", BACKUP, '"reports", ', ""],
];

const root = join(import.meta.dirname, ".."), folder = mkdtempSync(join(tmpdir(), "pursetalk-break-"));
const wanted = RULES.filter(([name]) => name.includes(process.argv[2] ?? ""));

function copy(name: string): string {
  const dir = join(folder, name);
  for (const part of ["server", "shared", "tests", "web", "package.json"]) cpSync(join(root, part), join(dir, part), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  return dir;
}

const TESTS = ["money", "days", "plan", "request", "store", "wait", "safety", "simulate", "connectors", "ai", "api", "attack", "screens", "words", "outbox", "extras"];
/** The tests closest to a file. They run first; the others only run when these notice nothing. */
const NEAR: [string, string[]][] = [["web/", ["words", "outbox", "extras"]], ["server/extras/", ["extras"]], ["shared/", ["money", "days"]], ["server/engine/", ["plan", "request"]], ["server/db/", ["store", "wait", "safety", "extras"]], ["server/connectors/", ["connectors"]], ["server/ai/", ["ai"]], ["server/", ["api", "attack"]]];

async function runFor(dir: string, file: string) {
  const near = NEAR.find(([start]) => file.startsWith(start))?.[1] ?? TESTS, first = await run(dir, near);
  return first.failed ? first : run(dir, TESTS.filter((t) => !near.includes(t)));
}

/** Runs tests. `all` waits for every one; otherwise it stops at the first that fails. */
function run(dir: string, names: string[], all = false): Promise<{ failed: string | null; passed: number }> {
  return new Promise((done, fail) => {
    const files = names.map((f) => `tests/${f}.test.ts`);
    const p = spawn(process.execPath, ["--test", "--test-reporter=tap", "--test-concurrency=2", "--test-timeout=30000", ...files], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    const first = () => /^not ok \d+ - (.*)$/m.exec(out)?.[1] ?? null;
    p.stdout.on("data", (d) => {
      out += String(d);
      if (!all && first() !== null) p.kill();
    });
    p.on("error", fail);
    p.on("close", (code) => done({ failed: first() ?? (code === 0 ? null : "the tests stopped early.ts"), passed: Number(/^# pass (\d+)/m.exec(out)?.[1] ?? 0) }));
  });
}

let missed = 0;
try {
  const clean = await run(copy("unchanged"), TESTS, true);
  if (clean.failed || clean.passed < 170) throw new Error(`The unchanged copy must pass first. Passed: ${clean.passed}. Failed: ${clean.failed}`);
  console.log(`Unchanged copy: ${clean.passed} tests pass. Now ${wanted.length} rules, one at a time.`);
  const queue = wanted.entries();
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (const [n, [name, file, from, to]] of queue) {
      const dir = copy(String(n)), path = join(dir, file), code = readFileSync(path, "utf8"), found = code.split(from).length - 1;
      if (found !== 1) {
        missed++;
        console.log(`FAIL ${name}: the code to switch off was found ${found} times in ${file}. Update this list.`);
        continue;
      }
      writeFileSync(path, code.replace(from, () => to));
      const { failed } = await runFor(dir, file);
      // A test file that can't run at all proves nothing: the replacement itself is broken.
      const why = failed === null ? "switched off, and no test noticed" : failed.endsWith(".ts") ? `the changed code can't run (${failed})` : null;
      if (why) missed++;
      console.log(why ? `FAIL ${name}: ${why}` : `ok   ${name}  <- ${failed}`);
      rmSync(dir, { recursive: true, force: true });
    }
  }));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(missed ? `${missed} of ${wanted.length} rules are not protected by a test.` : `All ${wanted.length} rules are protected.`);
process.exit(missed ? 1 : 0);
