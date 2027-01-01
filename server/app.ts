import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { isDay } from "../shared/days.ts";
import { PATHS } from "../shared/paths.ts";
import { AiBusy, Chain, providers } from "./ai/chain.ts";
import { Meter, Rate } from "./ai/meter.ts";
import { hide } from "./ai/numbers.ts";
import { checkReceipt, NotReceipt, RECEIPT_PROMPT } from "./ai/receipt.ts";
import { withoutGoogle } from "./ai/region.ts";
import { REFUSALS } from "./ai/say.ts";
import { Talk } from "./ai/talk.ts";
import type { Config } from "./config.ts";
import { openBox } from "./connectors/box.ts";
import { hear } from "./connectors/deepgram.ts";
import { Down } from "./connectors/http.ts";
import { openMemory } from "./connectors/pinecone.ts";
import { Queue } from "./connectors/queue.ts";
import { openWorkos } from "./connectors/workos.ts";
import { Backups } from "./db/backup.ts";
import { openDb, together, type Db } from "./db/open.ts";
import { Refused, type Purse } from "./db/store.ts";
import { monthToShow, reportLook } from "./extras/report.ts";
import { People, type Session, type Setup } from "./people.ts";
import { DOES } from "./routes/act.ts";
import { Drafts, kindOf, type Picture } from "./routes/pictures.ts";
import { state, talkKey, TALKS } from "./routes/state.ts";
import { Voice } from "./routes/voice.ts";

export interface Options {
  /** Where the data lives. ":memory:" keeps nothing. */
  data: string;
  /** The built screens. */
  web: string;
  config: Config;
  clock?: () => number;
  /** The header our host puts the visitor's address in. Without one, the address of the connection counts. */
  ipHeader?: string;
  timers?: boolean;
}

export interface Services {
  fetch: (r: Request, env?: object) => Response | Promise<Response>;
  db: Db;
  /** Everything that has to happen now and then. Safe to run at any time. */
  chores: () => Promise<void>;
  close: () => void;
}

const HOUR = 3_600_000, MOST_SOUND = 5_000_000, MOST_PICTURE = 8_000_000, LONGEST = 60;
/** The most in a day, for everybody together: sentences spoken and recordings heard. */
const SPEECH = 4000, LISTENING = 2000;
/** Taps a day that change something. Far more than anybody needs. */
const TAPS = { demo: 300, member: 1000 };
const SOUNDS = /^(?:audio\/(?:webm|mp4|ogg|mpeg|wav|x-m4a)|video\/webm)(?:;.*)?$/;
export const SAMPLES = ["corner-hardware.jpg", "sunrise-pharmacy.jpg", "city-water.jpg"];

/** A "no" with its own status, for things that aren't about the purse. */
class No extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 503;
  readonly code: string;
  constructor(status: No["status"], code: string, say: string) {
    super(say);
    this.status = status;
    this.code = code;
  }
}

/** The built screens' own font, or null before they are built. */
function ownFont(web: string): Buffer | null {
  const at = join(web, "assets"), file = existsSync(at) ? readdirSync(at).find((f) => /^hanken-grotesk-latin-wght-normal.*\.woff2$/.test(f)) : undefined;
  return file === undefined ? null : readFileSync(join(at, file));
}

export function openApp({ data, web, config, clock = Date.now, ipHeader = "", timers = true }: Options): Services {
  const memoryOnly = data === ":memory:";
  if (!memoryOnly) mkdirSync(data, { recursive: true, mode: 0o700 });
  const db = openDb(memoryOnly ? data : join(data, "purse.db")), backups = new Backups(db, memoryOnly ? null : join(data, "backups"), clock), meter = new Meter(db, clock);
  const memory = openMemory(config), box = openBox(config), workos = openWorkos(config), voice = new Voice(config), drafts = new Drafts(clock);
  const chain = new Chain(providers(config), meter, clock), talk = new Talk({ chain, find: memory.find }), samples = new Map<number, string>(), look = reportLook(ownFont(web));

  const queue = new Queue(db, {
    async remember(d) {
      const { userId, requestId } = d as { userId: number; requestId: number }, p = people.purse(userId), r = p.request(requestId);
      await memory.save(p.user().space, r.id, hide(`Wanted ${r.name}. ${r.said} ${r.reason}`.trim()));
    },
    async upload(d) {
      const { userId, fileId } = d as { userId: number; fileId: number }, p = people.purse(userId), f = p.waitingFile(fileId);
      if (f) p.fileMoved(fileId, await box.save(p.user().space, f.name, f.locked));
    },
    async "upload-report"(d) {
      const { userId, name } = d as { userId: number; name: string }, p = people.purse(userId), f = p.waitingReport(name);
      if (f) p.reportMoved(name, await box.save(p.user().space, name, f.locked));
    },
    "forget-memory": (d) => memory.empty((d as { space: string }).space),
    "forget-sign-in": (d) => workos.remove((d as { workosId: string }).workosId),
  }, clock);
  const people: People = new People(db, workos, backups, queue, clock);

  /** Queued work, without anybody waiting for it. */
  const work = () => void queue.run().catch((e: unknown) => console.error("The queue stopped:", e instanceof Error ? e.message : "unknown"));

  async function chores(): Promise<void> {
    await people.clear();
    meter.clear();
    await queue.run();
    const today = day();
    if (meter.take(today, "backup", 1)) await backups.make().catch((e: unknown) => {
      meter.giveBack(today, "backup");
      throw e;
    });
  }

  // Who is asking

  const secure = config.appUrl.startsWith("https:"), NAME = secure ? "__Host-purse" : "purse", STATE = secure ? "__Host-signin" : "signin";
  const cookie = { httpOnly: true, secure, sameSite: "Lax", path: "/" } as const;
  const keepToken = (c: Context, token: string, demo: boolean) => setCookie(c, NAME, token, { ...cookie, maxAge: demo ? 24 * 3600 : 60 * 24 * 3600 });
  const everything = new Rate(600, 60_000, clock), demos = new Rate(20, 24 * HOUR, clock), signIns = new Rate(60, HOUR, clock), talks = new Rate(150, 24 * HOUR, clock), clips = new Rate(400, 24 * HOUR, clock), heard = new Rate(200, 24 * HOUR, clock);
  const address = (c: Context) => (ipHeader && c.req.header(ipHeader)) || (c.env ? (getConnInfo(c).remote.address ?? "") : "");
  const tooMany = () => new No(429, "too-many", "That was a lot at once. Please wait a little.");

  async function session(c: Context): Promise<Session> {
    const s = await people.who(getCookie(c, NAME));
    if (!s) throw new No(401, "signed-out", "Please sign in or try the demo.");
    return s;
  }
  async function mine(c: Context): Promise<{ s: Session; p: Purse }> {
    const s = await session(c);
    if (s.userId === null) throw new No(409, "setup", "Set up your purse first.");
    return { s, p: people.purse(s.userId) };
  }
  async function body(c: Context): Promise<Record<string, unknown>> {
    const b: unknown = await c.req.json<unknown>().catch(() => null);
    if (typeof b !== "object" || b === null || Array.isArray(b)) throw new No(400, "bad-input", "That can’t be read.");
    return b as Record<string, unknown>;
  }
  function tapKey(v: unknown): string {
    if (typeof v !== "string" || !/^[\w-]{1,60}$/.test(v)) throw new No(400, "bad-input", "This tap has no key.");
    return v;
  }

  const day = () => new Date(clock()).toISOString().slice(0, 10);
  /** New speech costs money, and so does listening, so there is a limit for each address and one for everybody together. */
  const maySpeak = (c: Context) => () => clips.ok(address(c)) && meter.take(day(), "speech", SPEECH);
  const mayListen = (c: Context) => heard.ok(address(c)) && meter.take(day(), "listening", LISTENING);

  const app = new Hono();
  /** Whatever is in somebody's file, the browser gives it no rights. The first rule here has the last word. */
  app.use("/api/file/*", secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'none'"], sandbox: [] } }));
  app.use("/api/report/*", secureHeaders({ contentSecurityPolicy: look.rules }));
  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], imgSrc: ["'self'", "blob:", "data:"], mediaSrc: ["'self'", "blob:"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] },
    permissionsPolicy: { microphone: ["self"], camera: [], geolocation: [] },
  }));

  /** Says "ok" only when the database really answers. The deploy script and the daily check read this. */
  app.get("/healthz", (c) => {
    c.header("Cache-Control", "no-store");
    db.prepare("SELECT count(*) FROM users").get();
    return c.json({ ok: true });
  });

  app.use("/api/*", async (c: Context, next) => {
    c.header("Cache-Control", "no-store");
    if (!everything.ok(address(c))) throw tooMany();
    if (c.req.method !== "GET") {
      // A page on another site can make a browser send its cookies along, but it can't hide where it is from.
      const from = c.req.header("origin"), host = c.req.header("host") ?? new URL(c.req.url).host;
      if (!from || !URL.canParse(from) || (from !== new URL(config.appUrl).origin && new URL(from).host !== host)) throw new No(403, "other-site", "That came from another site.");
    }
    await next();
  });
  const small = bodyLimit({ maxSize: 64_000, onError: () => Promise.reject(new No(413, "too-large", "That is too much at once.")) });
  for (const path of ["/api/try", "/api/setup", "/api/note", "/api/do", "/api/leave", "/api/forget"]) app.use(path, small);

  // Coming in and leaving

  app.post("/api/try", async (c) => {
    if (!demos.ok(address(c))) throw tooMany();
    const token = people.startDemo((await body(c)) as unknown as Setup), s = (await people.who(token))!;
    keepToken(c, token, true);
    work();
    return c.json(state(people.purse(s.userId!), s, meter));
  });

  app.get("/login", (c) => {
    if (!signIns.ok(address(c))) throw tooMany();
    const { url, state: kept } = people.begin();
    setCookie(c, STATE, kept, { ...cookie, maxAge: 900 });
    return c.redirect(url);
  });

  app.get("/callback", async (c) => {
    const { state: given, code } = c.req.query(), kept = getCookie(c, STATE);
    deleteCookie(c, STATE, cookie);
    try {
      if (!given || !code) throw new Refused("old-sign-in");
      keepToken(c, await people.finish(given, kept ?? "", code), false);
      return c.redirect("/");
    } catch (e) {
      if (e instanceof Refused || (e instanceof Down && e.kind === "refused")) return c.redirect("/?signin=again");
      if (e instanceof Down) return c.redirect("/?signin=down");
      throw e;
    }
  });

  app.post("/api/setup", async (c) => {
    const s = await session(c), id = people.setUp(s, (await body(c)) as unknown as Setup);
    return c.json(state(people.purse(id), { ...s, userId: id }, meter));
  });

  app.post("/api/leave", async (c) => {
    const s = await people.who(getCookie(c, NAME)), url = s && people.end(s);
    deleteCookie(c, NAME, cookie);
    return c.json({ url: url ?? "/" });
  });

  app.post("/api/forget", async (c) => {
    const s = await session(c);
    if ((await body(c))["confirm"] !== "DELETE") throw new No(400, "bad-input", "Type DELETE in capitals to confirm.");
    const done = await people.forget(s);
    deleteCookie(c, NAME, cookie);
    return c.json(done);
  });

  // The purse

  app.get("/api/me", async (c) => {
    const s = await session(c);
    if (s.userId === null) return c.json({ error: "setup", name: s.account?.name ?? "", email: s.account?.email ?? "" }, 409);
    return c.json(state(people.purse(s.userId), s, meter));
  });

  app.post("/api/do", async (c) => {
    const { s, p } = await mine(c), b = await body(c), key = tapKey(b["key"]), what = b["what"];
    if (!meter.take(day(), `taps ${p.id}`, p.user().demo ? TAPS.demo : TAPS.member)) throw new No(429, "too-many", "That’s a lot of changes for one day. Please go on tomorrow.");
    if (what === "receipt") {
      const picture = drafts.get(p.id, b["file"]);
      if (!picture) throw new No(404, "not-found", "That picture isn’t here any more. Please add it again.");
      together(db, () => {
        const day = isDay(b["day"]) ? b["day"] : p.today(), { entryId, fileId } = p.addReceipt(`${key}.r`, { name: b["name"] as string, amount: b["amount"] as number, day, category: "Other" }, picture);
        if (!p.reply(key)) {
          p.keep(key, "", { lines: ["Receipt saved and written down."], entries: [entryId] });
          queue.add("upload", { userId: p.id, fileId }, p.id);
        }
      });
      work();
    } else if (what === "report") {
      together(db, () => {
        const { name } = p.saveReport(`${key}.m`, b["month"]);
        if (name) queue.add("upload-report", { userId: p.id, name }, p.id);
      });
      work();
    } else {
      const act = typeof what === "string" && Object.hasOwn(DOES, what) ? DOES[what] : undefined;
      if (!act) throw new No(400, "bad-input", "That can’t be done.");
      if (!p.reply(key)) together(db, () => {
        act(p, key, b);
        if (what === "answer" && b["action"] !== "wait") people.remember(p, b["id"] as number);
      });
      if (what === "answer") work();
    }
    return c.json(state(p, s, meter));
  });

  app.get("/api/entries", async (c) => c.json((await mine(c)).p.history()));

  app.get("/api/download", async (c) => {
    const { p } = await mine(c);
    c.header("Content-Disposition", `attachment; filename="pursetalk-${p.today()}.json"`);
    return c.body(JSON.stringify(p.everything(), null, 2), 200, { "Content-Type": "application/json" });
  });

  // Talking

  /** Counts one message of the person's day, and of their address. */
  function spend(c: Context, p: Purse): () => void {
    const limit = p.user().demo ? TALKS.demo : TALKS.member;
    if (!talks.ok(address(c)) || !meter.take(...talkKey(p), limit)) throw new No(429, "limit", `That’s all the talking for today. You can still write things down with the form.`);
    return () => meter.giveBack(...talkKey(p));
  }
  async function turn(c: Context, s: Session, p: Purse, key: string, said: string) {
    const u = p.user(), m = await talk.hear(p, key, said, withoutGoogle(u.country, u.zone), () => spend(c, p));
    if (u.voice) voice.warm(m, u.currency, maySpeak(c));
    return c.json(state(p, s, meter));
  }

  app.post("/api/note", async (c) => {
    const { s, p } = await mine(c), b = await body(c);
    if (typeof b["text"] !== "string" || b["text"].length > 1000) throw new No(400, "bad-input", "Please use fewer words.");
    return turn(c, s, p, tapKey(b["key"]), b["text"]);
  });

  app.post("/api/voice", bodyLimit({ maxSize: MOST_SOUND, onError: () => Promise.reject(new No(413, "too-large", "That recording is too long.")) }), async (c) => {
    const { s, p } = await mine(c), key = tapKey(c.req.query("key")), type = c.req.header("content-type") ?? "";
    if (!SOUNDS.test(type)) throw new No(415, "bad-sound", "This browser’s recordings can’t be read. Please type instead.");
    if (p.reply(key)) return c.json(state(p, s, meter));
    if (meter.used(...talkKey(p)) >= (p.user().demo ? TALKS.demo : TALKS.member)) spend(c, p);
    if (!mayListen(c)) throw new Down("deepgram", "busy");
    const { text, seconds } = await hear(config, new Uint8Array(await c.req.arrayBuffer()), type, p.names().bills.map((b) => b.name));
    if (seconds > LONGEST) throw new No(422, "too-long", "Please keep it under 45 seconds.");
    if (!text) throw new No(422, "no-words", "I didn’t hear any words. Try again, a little closer.");
    return turn(c, s, p, key, text);
  });

  app.get("/api/sound/:message/:line", async (c) => {
    const { p } = await mine(c), n = (v: string) => (/^\d{1,9}$/.test(v) ? Number(v) : -1), line = p.message(n(c.req.param("message")))?.data.lines[n(c.req.param("line"))];
    if (!line) throw new No(404, "not-found", "That isn’t here any more.");
    return c.body(new Uint8Array(await voice.clip(line, p.user().currency, maySpeak(c))), 200, { "Content-Type": "audio/mpeg" });
  });

  // Receipts

  app.post("/api/receipt", bodyLimit({ maxSize: MOST_PICTURE, onError: () => Promise.reject(new No(413, "too-large", "That picture is too large.")) }), async (c) => {
    const { p } = await mine(c), u = p.user(), sample = c.req.header("content-type")?.startsWith("application/json") ? (await body(c))["sample"] : undefined;
    let picture: Picture;
    if (sample !== undefined) {
      const file = typeof sample === "number" ? SAMPLES[sample] : undefined;
      if (!file) throw new No(404, "not-found", "That sample isn’t here.");
      picture = { type: "image/jpeg", bytes: readFileSync(new URL(`samples/${file}`, import.meta.url)) };
    } else {
      if (u.demo) throw new No(403, "samples-only", "In the demo, please choose a sample. Sign in to add your own.");
      const bytes = new Uint8Array(await c.req.arrayBuffer()), type = kindOf(bytes);
      if (!type) throw new No(415, "bad-picture", "Please choose a picture or a PDF.");
      picture = { type, bytes };
    }
    const known = typeof sample === "number" ? samples.get(sample) : undefined, read = (said: string) => ({ said, receipt: checkReceipt(said, u.currency, p.today()) });
    if (!known && u.demo && !talks.ok(address(c))) throw tooMany();
    const giveBack = known || u.demo ? () => undefined : spend(c, p);
    try {
      const { said, receipt } = known ? read(known) : (await chain.ask({ system: RECEIPT_PROMPT, text: "Read this receipt.", image: { type: picture.type, data: picture.bytes } }, withoutGoogle(u.country, u.zone), read)).value;
      if (typeof sample === "number") samples.set(sample, said); // the picture never changes, so it is read once
      return c.json({ ...receipt, file: drafts.put(p.id, picture) });
    } catch (e) {
      giveBack();
      throw e;
    }
  });

  app.get("/api/file/:entry", async (c) => {
    const { p } = await mine(c), entry = c.req.param("entry"), f = await p.file(/^\d{1,9}$/.test(entry) ? Number(entry) : -1, box.read);
    return c.body(new Uint8Array(f.bytes), 200, { "Content-Type": f.type, "Content-Disposition": f.type === "application/pdf" ? `attachment; filename="receipt-${entry}.pdf"` : "inline" });
  });

  const showReport = (p: Purse, month: string) => ({ months: p.months(), month, ...p.report(month) });
  app.get("/api/report", async (c) => {
    const { p } = await mine(c), month = monthToShow(p.months(), p.today());
    return c.json(month === null ? { months: [], month } : showReport(p, month));
  });
  app.get("/api/report/:month", async (c) => c.json(showReport((await mine(c)).p, c.req.param("month"))));
  app.get("/api/report/:month/file", async (c) => c.html(look.page(await (await mine(c)).p.reportFile(c.req.param("month"), box.read))));

  app.all("/api/*", () => {
    throw new No(404, "not-found", "That isn’t here.");
  });
  // The names of built files change with their content, so a browser can keep them.
  app.use("/assets/*", async (c, next) => {
    await next();
    if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  const page = serveStatic({ root: web, path: "index.html", onFound: (_, c) => c.header("Cache-Control", "no-cache") });
  for (const path of PATHS) app.get(path, page);
  app.use(serveStatic({ root: web }));
  // An unknown address gets the same page, which says so, but honestly as a 404.
  app.get("*", async (c, next) => {
    if (!c.req.header("accept")?.includes("text/html")) return next();
    const found = await page(c, () => Promise.resolve());
    return found instanceof Response ? new Response(found.body, { status: 404, headers: found.headers }) : next();
  });
  app.notFound((c) => c.text("This page isn’t here.", 404));

  app.onError((e, c) => {
    const no = (status: No["status"], error: string, say: string) => {
      c.header("Cache-Control", "no-store");
      return c.req.path.startsWith("/api/") ? c.json({ error, say }, status) : c.text(say, status);
    };
    if (e instanceof No) return no(e.status, e.code, e.message);
    if (e instanceof Refused) return no(e.code === "not-found" ? 404 : e.code === "bad-input" || e.code === "key-reused" ? 400 : 409, e.code, e.message === e.code ? (REFUSALS[e.code] ?? "That can’t be done now.") : e.message);
    if (e instanceof AiBusy) return no(503, "ai-busy", "My helpers are busy. Please use the form, or try again in a minute.");
    if (e instanceof NotReceipt) return no(422, "not-a-receipt", "That doesn’t look like a receipt.");
    if (e instanceof Down) {
      console.warn(e.message);
      const [code, say]: [string, string] = e.service === "deepgram" ? ["voice-down", "I can’t hear or speak right now. Please type instead."] : e.service === "workos" ? ["sign-in-down", "Sign-in isn’t answering right now. Please try again soon."] : ["files-down", "Your files can’t be opened right now. Please try again soon."];
      return no(503, code, say);
    }
    console.error(e);
    return no(503, "fault", "Something went wrong. Please try again.");
  });

  const safely = () => void chores().catch((e: unknown) => console.error("Chores failed:", e instanceof Error ? e.message : "unknown"));
  const hourly = timers ? setInterval(safely, HOUR) : undefined, often = timers ? setInterval(work, 30_000) : undefined;
  if (timers) safely();
  let open = true;
  return {
    fetch: (r, env) => app.fetch(r, env), db, chores,
    close: () => {
      clearInterval(hourly);
      clearInterval(often);
      queue.stop();
      if (open) db.close();
      open = false;
    },
  };
}
