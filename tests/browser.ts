import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { openApp, type Services } from "../server/app.ts";
import { sample } from "../shared/sample.ts";
import { Clock, folder } from "./db.ts";
import { fake, json, type Fake } from "./fake.ts";

export const SITE = "http://localhost:8080", TODAY = "2026-12-29";
export const setup = (more: object = {}) => ({ ...sample(TODAY, "USD"), currency: "USD", country: "NG", zone: "Africa/Lagos", ...more });
export const reads = (items: object[], question = "none", past = 0) => json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: items.map((i) => ({ kind: "spent", name: "Lunch", amount: 1, times: 1, day: TODAY, cash: false, category: "Food", match: "", ...i })), question, past }) }] } }] });
export interface State {
  user: { name: string; currency: string; demo: boolean; email: string | null };
  plan: { daily: number; left: number; spentToday: number };
  entries: { id: number; name: string; amount: number; deleted: boolean; receipt: boolean }[];
  bills: { id: number; name: string }[];
  asking: { id: number; decision: { kind: string } } | null;
  waiting: { ready: boolean } | null;
  messages: { id: number; who: string; text: string; data: { lines: string[]; want?: number; confirm?: object } }[];
  talk: { left: number; limit: number };
  kept: { total: number };
}
type Out = { status: number; body: Record<string, unknown> & Partial<State> & { error?: string; say?: string }; raw: Response };

/** A browser with its own cookies. */
export class Browser {
  private readonly app: Services;
  readonly cookies = new Map<string, string>();
  readonly ip: string;
  static n = 0;
  constructor(app: Services, ip = `10.0.0.${++Browser.n}`) {
    this.app = app;
    this.ip = ip;
  }
  async go(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Out> {
    const raw = await this.app.fetch(new Request(SITE + path, {
      method, redirect: "manual", headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), "x-test-ip": this.ip, ...(method === "GET" ? {} : { origin: SITE }), ...(body === undefined || body instanceof Uint8Array ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body) }),
    }));
    for (const c of raw.headers.getSetCookie()) {
      const [k, v] = c.split(";")[0]!.split("=") as [string, string];
      if (v) this.cookies.set(k, v);
      else this.cookies.delete(k);
    }
    return { status: raw.status, body: raw.headers.get("content-type")?.includes("json") ? ((await raw.clone().json()) as Out["body"]) : {}, raw };
  }
  get = (path: string) => this.go("GET", path);
  post = (path: string, body: unknown = {}, headers?: Record<string, string>) => this.go("POST", path, body, headers);
  /** Does one thing with a fresh key and returns the new state. */
  do = (what: string, more: object = {}, key = `k${++Browser.n}`) => this.post("/api/do", { key, what, ...more });
  note = (text: string, key = `n${++Browser.n}`) => this.post("/api/note", { key, text });
}

export async function site(t: TestContext) {
  const f: Fake = await fake(t), clock = new Clock(), data = folder(t);
  f.on("/pinecone", json({ result: { hits: [] } })).on("/gemini", reads([{ amount: 11.5 }])).on("/v1/speak", { body: Buffer.alloc(60_000), type: "audio/mpeg" });
  const app = openApp({ data, web: "dist", config: f.config({ appUrl: SITE }), clock: clock.read, ipHeader: "x-test-ip", timers: false });
  t.after(() => app.close());
  return { f, clock, data, app, browser: (ip?: string) => new Browser(app, ip) };
}
export async function demo(app: { browser: (ip?: string) => Browser }, more: object = {}) {
  const b = app.browser(), r = await b.post("/api/try", setup(more));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return b;
}
const token = (sid: string) => `h.${Buffer.from(JSON.stringify({ sid })).toString("base64url")}.s`;
export const signedIn = (id: string, refresh = "r1") => json({ user: { id, email: `${id}@b.test`, first_name: "Ada" }, access_token: token(`session_${id}`), refresh_token: refresh });
export async function signIn(s: Awaited<ReturnType<typeof site>>, id: string) {
  const b = s.browser(), go = await b.get("/login"), state = new URL(go.raw.headers.get("location")!).searchParams.get("state")!;
  s.f.on("/authenticate", signedIn(id));
  const back = await b.get(`/callback?code=c1&state=${state}`);
  assert.deepEqual([go.status, back.status, back.raw.headers.get("location")], [302, 302, "/"]);
  return b;
}
