import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { addDays, localDay } from "../../shared/days.ts";
import { sample } from "../../shared/sample.ts";
import { api, outbox, Problem, sayOf, type ReadReceipt, type State } from "./api.ts";
import { go } from "./nav.tsx";
import { speaker } from "./sound.ts";
import { NOT_SAID, parseBalance, typed } from "./words.ts";

/** Everything the pages share: the person's purse, the open pop-up, messages, and how to change things. */

export type Pop =
  | { kind: "ask" | "afford" | "done" | "urgent" | "receipt" | "mic" | "pay" | "balance" | "delete" | "limit" | "checkup" | "report" }
  | { kind: "entry" | "paid" | "move"; id: number }
  | { kind: "bill" | "goal" | "trip" | "draft"; id?: number };

/** Who is here: still asking, nobody, somebody without a purse, or a purse. "down" is no answer at all. */
type Who = { is: "asking" } | { is: "down" } | { is: "nobody" } | { is: "new"; name: string } | { is: "here"; s: State };

export interface DraftBill { id: number; name: string; amount: number; nextDue: string; kind: "bill" | "sub" }
export interface Draft { currency: string; country: string; balance: string; payday: string; bills: DraftBill[]; example: boolean }

export type TalkState = "ready" | "busy" | "full";

interface App {
  who: Who;
  s: State | null;
  /** Does one thing on the server. Throws a Problem that is fit to show. */
  act: (what: string, more?: object) => Promise<State>;
  take: (s: State) => State;
  reload: () => Promise<void>;
  /** For buttons on a page: runs the work and shows any problem at the bottom of the screen. */
  tap: (work: () => Promise<unknown>) => Promise<void>;
  note: (text: string) => void;
  toast: string;
  pop: Pop | null;
  open: (p: Pop) => void;
  close: () => void;
  /** What was in use when the pop-up opened. */
  opener: RefObject<HTMLElement | null>;
  offline: boolean;
  /** "busy": the AI isn't answering, "full": today's messages are used. Both mean the typed form. */
  talk: TalkState;
  setBusy: () => void;
  /** The purse is happy for as long as the page stays. */
  cheer: boolean;
  setCheer: (on: boolean) => void;
  /** Entries deleted on this page; they stay in view until it is left. */
  gone: Set<number>;
  draft: Draft;
  setDraft: (d: Draft) => void;
  start: () => Promise<void>;
  leave: () => Promise<void>;
  forgotten: (message: string) => void;
  receipt: ReadReceipt | null;
  setReceipt: (r: ReadReceipt | null) => void;
}
const Context = createContext<App | null>(null);
export function useApp(): App {
  const app = useContext(Context);
  if (!app) throw new Error("Outside the app");
  return app;
}
/** For parts that are only shown once there is a purse. */
export function usePurse(): State {
  const { s } = useApp();
  if (!s) throw new Error("No purse is open");
  return s;
}

/** The server's clock, as well as we know it. A phone with a wrong clock still sees the right time left. */
let ahead = 0;
export const serverNow = () => Date.now() + ahead;
/** The time, four times a second until `until`, then still. */
export function useNow(until: number | null): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (until === null) return;
    const tick = () => { const t = serverNow(); setNow(t); if (t >= until) clearInterval(timer); };
    const timer = setInterval(tick, 250);
    tick();
    return () => clearInterval(timer);
  }, [until]);
  return now;
}

const HERE = "purse.here", BEFORE = "purse.before";
const keep = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* Private windows may refuse. Nothing here is needed. */ } };
const kept = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
/** True when this browser had a purse open before, so the front page needn't flash by. */
export const wasHere = () => kept(HERE) !== null;

export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export function newDraft(example: boolean, currency = "", country = ""): Draft {
  const [c = "", place = ""] = (kept(BEFORE) ?? "").split("|"), money = currency || c || "USD", today = localDay(Date.now(), zone), d = sample(today, money);
  const base = { currency: money, country: country || place || new Intl.Locale(navigator.language).region || NOT_SAID, example };
  return example ? { ...base, balance: typed(d.balance, money), payday: d.payday, bills: d.bills.map((b, id) => ({ ...b, id: id + 1 })) } : { ...base, balance: "", payday: "", bills: [] };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [who, setWho] = useState<Who>({ is: "asking" }), [toast, setToast] = useState(""), [pop, setPop] = useState<Pop | null>(null), [offline, setOffline] = useState(!navigator.onLine);
  const [busy, setBusyUntil] = useState(false), [cheer, setCheer] = useState(false), [draft, setDraftNow] = useState<Draft | null>(null), [receipt, setReceipt] = useState<ReadReceipt | null>(null);
  const gone = useRef(new Set<number>()), opener = useRef<HTMLElement | null>(null), toastTimer = useRef(0), busyTimer = useRef(0), newest = useRef(0), s = who.is === "here" ? who.s : null;

  const note = useCallback((text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), Math.max(3200, text.length * 60));
  }, []);

  /** An older answer that arrives late never replaces a newer one. */
  const take = useCallback((next: State): State => {
    if (next.now >= newest.current) {
      newest.current = next.now;
      ahead = next.now - Date.now();
      keep(HERE, "1");
      setWho({ is: "here", s: next });
    }
    setOffline(false);
    return next;
  }, []);

  const out = useCallback(() => {
    newest.current = 0;
    keep(HERE, null);
    outbox.clear();
    setPop(null);
    setReceipt(null);
    setDraftNow(null);
    setWho({ is: "nobody" });
  }, []);

  /** What every failed call has in common. */
  const failed = useCallback((e: unknown) => {
    if (!(e instanceof Problem)) return;
    if (e.code === "offline") setOffline(!navigator.onLine);
    if (e.code === "signed-out") { out(); go("/", { replace: true }); }
  }, [out]);

  const reload = useCallback(async () => {
    try {
      const sent = await outbox.flush();
      if (sent.refused[0]) note(sent.refused[0]);
      take(await api.me());
      if (sent.state && !sent.refused.length) note("I wrote down what was waiting on this device.");
    } catch (e) {
      const code = e instanceof Problem ? e.code : "";
      if (code === "signed-out") out();
      else if (code === "setup") { keep(HERE, "1"); setWho({ is: "new", name: typeof (e as Problem).more["name"] === "string" ? ((e as Problem).more["name"] as string) : "" }); }
      else {
        setOffline(!navigator.onLine);
        setWho((w) => (w.is === "here" || w.is === "new" ? w : { is: "down" }));
      }
    }
  }, [note, out, take]);

  const act = useCallback(async (what: string, more: object = {}) => {
    try {
      return take(await api.act(what, more));
    } catch (e) {
      failed(e);
      throw e;
    }
  }, [failed, take]);

  const tap = useCallback(async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (e) {
      failed(e);
      note(sayOf(e));
    }
  }, [failed, note]);

  // Ask once at the start, and again when the person comes back to the page or the connection returns. Never on a timer: that would keep our server awake.
  useEffect(() => {
    void reload();
    const back = () => { if (document.visibilityState === "visible") void reload(); };
    const online = () => { setOffline(false); void reload(); }, off = () => setOffline(true);
    document.addEventListener("visibilitychange", back);
    addEventListener("online", online);
    addEventListener("offline", off);
    return () => { document.removeEventListener("visibilitychange", back); removeEventListener("online", online); removeEventListener("offline", off); };
  }, [reload]);

  // At midnight the day's amount starts again, also on a page that stays open.
  const today = s?.today, myZone = s?.user.zone;
  useEffect(() => {
    if (!today || !myZone) return;
    const timer = setInterval(() => { if (localDay(serverNow(), myZone) !== today) { clearInterval(timer); void reload(); } }, 30_000);
    return () => clearInterval(timer);
  }, [today, myZone, reload]);

  const isNew = who.is === "new", value = useMemo<App>(() => {
    const now = draft ?? newDraft(!isNew);
    return {
      who, s, act, take, reload, tap, note, toast, pop, offline, cheer, setCheer, gone: gone.current, receipt, setReceipt,
      opener, open: (p) => { if (!pop && document.activeElement instanceof HTMLElement) opener.current = document.activeElement; setToast(""); setPop(p); }, close: () => { setPop(null); setReceipt(null); },
      talk: busy ? "busy" : s && s.talk.left <= 0 ? "full" : "ready",
      setBusy: () => { setBusyUntil(true); clearTimeout(busyTimer.current); busyTimer.current = window.setTimeout(() => setBusyUntil(false), 60_000); },
      draft: now, setDraft: setDraftNow,
      start: async () => {
        const { currency, country, bills } = now, today = localDay(Date.now(), zone), balance = now.balance ? parseBalance(now.balance, currency) : null;
        await api.start({ currency, country, zone, balance: balance ?? (isNew ? 0 : sample(today, currency).balance), payday: now.payday || addDays(today, 30), bills: bills.map(({ name, amount, nextDue, kind }) => ({ name, amount, nextDue, kind })) }, !isNew).then(take);
        keep(BEFORE, `${currency}|${country}`);
        setDraftNow(null);
        go("/home");
      },
      leave: async () => {
        const { url } = await api.leave();
        speaker.stop();
        out();
        if (url === "/") go("/"); else location.assign(url);
      },
      forgotten: (message) => { speaker.stop(); keep(BEFORE, null); out(); go("/", { replace: true }); note(message); },
    };
  }, [who, s, act, take, reload, tap, note, toast, pop, offline, busy, cheer, draft, isNew, out, receipt]);

  return <Context value={value}>{children}</Context>;
}
