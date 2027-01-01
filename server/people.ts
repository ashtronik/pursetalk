import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isZone, localDay } from "../shared/days.ts";
import { sample } from "../shared/sample.ts";
import { Down } from "./connectors/http.ts";
import type { Queue } from "./connectors/queue.ts";
import type { SignedIn, Workos } from "./connectors/workos.ts";
import type { Backups } from "./db/backup.ts";
import { together, type Db } from "./db/open.ts";
import { createUser, Purse, Refused, type NewUser } from "./db/store.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Demo purses are deleted after this long. */
export const DEMO_LIFE = DAY;
const SESSION_LIFE = 60 * DAY, LOGIN_LIFE = HOUR / 4;
/** How often WorkOS is asked if a sign-in still stands, and how long we go on without an answer. */
const ASK_AGAIN = HOUR, WITHOUT_ANSWER = DAY;

export interface Setup {
  currency: string;
  country: string;
  zone: string;
  payday: string;
  balance: number;
  name?: string;
  bills: { name: string; amount: number; nextDue: string; kind: "bill" | "sub" }[];
}

export interface Session {
  token: Buffer;
  /** Null until the person has set up their purse. */
  userId: number | null;
  account: { id: number; workosId: string; email: string; name: string } | null;
  workosSession: string | null;
}

/** Only a fingerprint of a token is stored, so a copy of the database signs nobody in. */
const print = (token: string) => createHash("sha256").update(token).digest();

export class People {
  private readonly db: Db;
  private readonly workos: Workos;
  private readonly backups: Backups;
  private readonly queue: Queue;
  private readonly clock: () => number;
  private readonly asking = new Map<string, Promise<boolean>>();

  constructor(db: Db, workos: Workos, backups: Backups, queue: Queue, clock: () => number = Date.now) {
    this.db = db;
    this.workos = workos;
    this.backups = backups;
    this.queue = queue;
    this.clock = clock;
  }

  purse = (userId: number) => new Purse(this.db, userId, this.clock);

  // Demo

  /** A private copy of a made-up person's money. */
  startDemo(s: Setup): string {
    return together(this.db, () => {
      const now = this.clock(), d = sample(localDay(now, zoneOf(s)), s.currency), id = createUser(this.db, { ...plain(s), waitMinutes: 180, demo: true, name: d.name }, this.clock);
      const at = (ago: number) => new Purse(this.db, id, () => now - ago * DAY), p = this.purse(id);
      for (const [n, { ago, ...e }] of d.entries.entries()) at(ago).add(`seed ${n}`, [e]);
      for (const w of d.wants) {
        const r = at(w.ago).ask(`seed ask ${w.name}`, w);
        at(w.ago).answer(`seed wait ${w.name}`, r.id, "wait");
        new Purse(this.db, id, () => now - w.ago * DAY + 4 * HOUR).answer(`seed end ${w.name}`, r.id, w.end);
        this.remember(p, r.id);
      }
      this.addBills(p, s);
      const tv = p.bills().find((b) => b.name === "TV streaming"), gym = p.bills().find((b) => b.name === "Gym");
      if (tv && tv.amount > d.tvBefore) {
        p.editBill("seed tv before", tv.id, { ...tv, amount: d.tvBefore });
        p.editBill("seed tv", tv.id, tv);
      }
      if (gym) p.worry("seed gym", gym.id);
      for (const g of d.goals) {
        const goal = p.addGoal(`seed ${g.name}`, g);
        if (g.aside && g.aside <= p.plan().safe) p.moveSavings(`seed ${g.name} aside`, goal, g.aside);
      }
      for (const t of d.trips) if (t.amount <= p.plan().safe) p.addTrip(`seed ${t.name}`, t);
      return this.open({ userId: id });
    });
  }

  // Signing in

  /** Where to send the browser, and the secret it has to bring back. */
  begin(): { url: string; state: string } {
    if (!this.workos.ready) throw new Down("workos", "off");
    const { url, state, verifier } = this.workos.start();
    this.db.prepare("INSERT INTO logins (state, created_at, verifier) VALUES (?, ?, ?)").run(print(state), this.clock(), verifier);
    return { url, state };
  }

  /** `kept` is the state in the browser's own cookie. Without it, somebody else's sign-in could be slipped in. */
  async finish(state: string, kept: string, code: string): Promise<string> {
    const a = print(state), same = timingSafeEqual(a, print(kept));
    const login = this.db.prepare("DELETE FROM logins WHERE state = ? RETURNING created_at, verifier").get(a) as { created_at: number; verifier: string } | undefined;
    if (!same || !login || this.clock() - login.created_at > LOGIN_LIFE) throw new Refused("old-sign-in", "That sign-in is too old. Please start again.");
    const who = await this.workos.finish(code, login.verifier);
    return together(this.db, () => {
      const id = this.db.prepare("INSERT INTO accounts (created_at, workos_id, email, name) VALUES (?, ?, ?, ?) ON CONFLICT (workos_id) DO UPDATE SET email = excluded.email RETURNING id").get(this.clock(), who.id, who.email, [...who.name].slice(0, 40).join(""))!["id"] as number;
      return this.open({ accountId: id, who });
    });
  }

  private open(s: { userId?: number; accountId?: number; who?: SignedIn }): string {
    const token = randomBytes(32).toString("base64url"), now = this.clock();
    this.db.prepare("INSERT INTO sessions (token, created_at, account_id, user_id, workos_session, refresh, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(print(token), now, s.accountId ?? null, s.userId ?? null, s.who?.session ?? null, s.who?.refresh ?? null, now);
    return token;
  }

  /** Who this browser belongs to, or null. */
  async who(token: string | undefined): Promise<Session | null> {
    if (!token) return null;
    const key = print(token), s = this.db.prepare(`SELECT s.*, a.workos_id, a.email, a.name, a.user_id AS mine, u.created_at AS born FROM sessions s
      LEFT JOIN accounts a ON a.id = s.account_id LEFT JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(key);
    if (!s) return null;
    const now = this.clock(), account = s["account_id"] as number | null;
    if (account === null) return now - (s["born"] as number) > DEMO_LIFE ? null : { token: key, userId: s["user_id"] as number, account: null, workosSession: null };
    if (now - (s["created_at"] as number) > SESSION_LIFE) return this.close(key);
    if (now - (s["checked_at"] as number) > ASK_AGAIN && !(await this.stillSignedIn(key, s["refresh"] as string, s["checked_at"] as number))) return this.close(key);
    return { token: key, userId: s["mine"] as number | null, account: { id: account, workosId: s["workos_id"] as string, email: s["email"] as string, name: s["name"] as string }, workosSession: s["workos_session"] as string };
  }

  /** Two tabs ask at the same moment, but a refresh token works once: they share one question. */
  private stillSignedIn(key: Buffer, refresh: string, checked: number): Promise<boolean> {
    const id = key.toString("hex");
    let asked = this.asking.get(id);
    if (!asked) {
      asked = this.workos.refresh(refresh).then((who) => {
        if (who) this.db.prepare("UPDATE sessions SET refresh = ?, workos_session = ?, checked_at = ? WHERE token = ?").run(who.refresh, who.session, this.clock(), key);
        return who !== null;
      }, (e: unknown) => {
        if (!(e instanceof Down)) throw e;
        return this.clock() - checked < WITHOUT_ANSWER; // WorkOS is down, not the person
      }).finally(() => this.asking.delete(id));
      this.asking.set(id, asked);
    }
    return asked;
  }

  private close(key: Buffer): null {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(key);
    return null;
  }

  /** Ends the session here, and says where to end it at WorkOS. */
  end(s: Session): string | null {
    this.close(s.token);
    return s.workosSession && this.workos.end(s.workosSession);
  }

  /** The first purse of a signed-in person. Pressing the button twice makes one. */
  setUp(s: Session, setup: Setup): number {
    return together(this.db, () => {
      if (!s.account) throw new Refused("not-found");
      const there = this.db.prepare("SELECT user_id FROM accounts WHERE id = ?").get(s.account.id)?.["user_id"];
      if (typeof there === "number") return there;
      const id = createUser(this.db, { ...plain(setup), waitMinutes: 180, demo: false, name: setup.name ?? s.account.name }, this.clock);
      this.addBills(this.purse(id), setup);
      this.db.prepare("UPDATE accounts SET user_id = ? WHERE id = ?").run(id, s.account.id);
      return id;
    });
  }

  private addBills(p: Purse, s: Setup): void {
    if (!Array.isArray(s.bills) || s.bills.length > 30) throw new Refused("bad-input", "That is too many bills.");
    if (s.bills.some((b: unknown) => typeof b !== "object" || b === null)) throw new Refused("bad-input", "One of the bills can’t be read.");
    s.bills.forEach((b, n) => p.addBill(`setup bill ${n}`, b));
  }

  /** Keeps a decided want where it can be found by meaning later. */
  remember(p: Purse, requestId: number): void {
    this.queue.add("remember", { userId: p.id, requestId }, p.id);
  }

  // Leaving

  /** Deletes a person everywhere we can, and queues the rest. Their file key goes first, so files left at Box can't be opened by anyone. */
  async forget(s: Session): Promise<{ memory: boolean; signIn: boolean }> {
    const id = s.userId, account = s.account;
    const jobs: number[] = [];
    const elsewhere = () => {
      if (id !== null) jobs.push(this.queue.add("forget-memory", { space: this.purse(id).user().space }, null));
      if (account) jobs.push(this.queue.add("forget-sign-in", { workosId: account.workosId }, null));
    };
    if (id !== null) await this.backups.forget([id], elsewhere);
    else if (account) together(this.db, () => {
      elsewhere();
      this.db.prepare("DELETE FROM sessions WHERE account_id = ?").run(account.id);
      this.db.prepare("DELETE FROM accounts WHERE id = ?").run(account.id);
    });
    await Promise.race([this.queue.run(), new Promise((go) => setTimeout(go, 6000).unref())]); // whatever takes longer is finished later
    return { memory: id === null || this.queue.done(jobs[0]!), signIn: !account || this.queue.done(jobs.at(-1)!) };
  }

  /** Removes demos that are over and sign-ins nobody finished. */
  async clear(): Promise<number> {
    const now = this.clock();
    this.db.prepare("DELETE FROM logins WHERE created_at < ?").run(now - LOGIN_LIFE);
    const old = this.db.prepare("SELECT id, space FROM users WHERE demo = 1 AND created_at < ?").all(now - DEMO_LIFE) as { id: number; space: string }[];
    if (old.length) await this.backups.forget(old.map((u) => u.id), () => old.forEach((u) => this.queue.add("forget-memory", { space: u.space }, null)));
    return old.length;
  }
}

function zoneOf(s: Setup): string {
  if (!isZone(s.zone)) throw new Refused("bad-input", "Your time zone is not known.");
  return s.zone;
}
const plain = (s: Setup): Pick<NewUser, "currency" | "country" | "zone" | "payday" | "balance"> => ({ currency: s.currency, country: s.country, zone: s.zone, payday: s.payday, balance: s.balance });
