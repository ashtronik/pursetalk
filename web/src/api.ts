import type { Receipt } from "../../server/ai/receipt.ts";
import type { Report } from "../../server/extras/report.ts";
import type { Setup } from "../../server/people.ts";
import type { State } from "../../server/routes/state.ts";

export type { State };
export type EntryRow = State["entries"][number];
export type BillRow = State["bills"][number];
export type GoalRow = State["goals"][number];
export type TripRow = State["trips"][number];
export type MessageRow = State["messages"][number];

/** Anything the server refused, or "offline" when it couldn't be reached. `message` is always fit to show. */
export class Problem extends Error {
  readonly code: string;
  readonly more: Record<string, unknown>;
  constructor(code: string, say: string, more: Record<string, unknown> = {}) {
    super(say);
    this.code = code;
    this.more = more;
  }
}
export const sayOf = (e: unknown): string => {
  if (e instanceof Problem) return e.message;
  console.error(e);
  return "Something went wrong. Please try again.";
};

const LONGEST = 60_000;

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response, body: unknown;
  try {
    r = await fetch(path, { ...init, signal: AbortSignal.timeout(LONGEST) });
    body = await r.json().catch((e: unknown) => { if (r.ok) throw e; return null; });
  } catch {
    throw new Problem("offline", "I couldn’t reach PurseTalk. Check your connection and try again.");
  }
  if (r.ok) return body as T;
  const { error = "fault", say = "Something went wrong. Please try again.", ...more } = (body ?? {}) as { error?: string; say?: string };
  throw new Problem(error, say, more);
}
const send = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const newKey = () => crypto.randomUUID();
/** What was sent without an answer coming back. Sent again, it keeps its key, so the server never does it twice. */
const unanswered = new Map<string, string>();

async function keyed(path: string, body: object): Promise<State> {
  const id = path + JSON.stringify(body), key = unanswered.get(id) ?? newKey();
  unanswered.set(id, key);
  const again = (e: unknown) => { if (e instanceof Problem && e.code === "offline" && navigator.onLine) return send<State>(path, { ...body, key }); throw e; };
  try {
    const s = await send<State>(path, { ...body, key }).catch(again);
    unanswered.delete(id);
    return s;
  } catch (e) {
    if (!(e instanceof Problem) || e.code !== "offline") unanswered.delete(id);
    throw e;
  }
}

export const api = {
  me: () => call<State>("/api/me"),
  start: (setup: Setup, demo: boolean) => send<State>(demo ? "/api/try" : "/api/setup", setup),
  act: (what: string, more: object = {}) => keyed("/api/do", { ...more, what }),
  /** With a key of its own, for things that must happen once a day whichever tab asks. */
  once: (key: string, what: string) => send<State>("/api/do", { key, what }),
  note: (text: string) => keyed("/api/note", { text }),
  voice: (sound: Blob) => call<State>(`/api/voice?key=${newKey()}`, { method: "POST", headers: { "content-type": sound.type }, body: sound }),
  sample: (n: number) => send<ReadReceipt>("/api/receipt", { sample: n }),
  picture: (file: File) => call<ReadReceipt>("/api/receipt", { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file }),
  /** One month in numbers; without a month, the one worth reading now. */
  report: (month = "") => call<MonthReport>(`/api/report${month && `/${month}`}`),
  leave: () => send<{ url: string }>("/api/leave", {}),
  forget: () => send<{ memory: boolean; signIn: boolean }>("/api/forget", { confirm: "DELETE" }),
};
export type MonthReport = { months: string[]; month: null } | { months: string[]; month: string; report: Report; saved: boolean };
export type ReadReceipt = Receipt & { file: string };

/** Notes and forms written while offline. They wait on this device and go out, in order, once there is a connection. */
const BOX = "purse.waiting";
type Waiting = { path: "/api/note" | "/api/do"; body: object & { key: string } };
const read = (): Waiting[] => { try { return JSON.parse(localStorage.getItem(BOX) ?? "[]") as Waiting[]; } catch { return []; } };
const write = (list: Waiting[]) => { try { if (list.length) localStorage.setItem(BOX, JSON.stringify(list)); else localStorage.removeItem(BOX); } catch { /* A browser that keeps nothing: the person was told to try again. */ } };
export const outbox = {
  /** False when this browser can't keep it. */
  add(path: Waiting["path"], body: object): boolean {
    const list = [...read(), { path, body: { ...body, key: newKey() } }];
    write(list);
    return read().length === list.length;
  },
  clear: () => write([]),
  size: () => read().length,
  /** Sends what waits. Stops at the first one that can't get through; one that is refused is dropped and its reason returned. Asked twice at once, it runs once. */
  flush: () => (flushing ??= flush().finally(() => { flushing = null; })),
};

interface Flushed { state: State | null; refused: string[] }
let flushing: Promise<Flushed> | null = null;
async function flush(): Promise<Flushed> {
  let state: State | null = null;
  const refused: string[] = [];
  for (let first = read()[0]; first; first = read()[0]) {
    const { path, body } = first;
    try {
      state = await send<State>(path, body);
    } catch (e) {
      if (!(e instanceof Problem) || ["offline", "fault", "ai-busy", "too-many", "signed-out", "limit"].includes(e.code)) break;
      refused.push(e.message);
    }
    // By its key: another tab may have taken it off the list already.
    write(read().filter((w) => w.body.key !== body.key));
  }
  return { state, refused };
}
