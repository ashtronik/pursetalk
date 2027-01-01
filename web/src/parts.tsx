import { useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { decimals, format } from "../../shared/money.ts";
import type { Path } from "../../shared/paths.ts";
import type { EntryRow } from "./api.ts";
import { Buddy, Icon, Leaf, Ring, Thing, type IconName, type ThingName } from "./art.tsx";
import { Link } from "./nav.tsx";
import { useApp, useNow, usePurse } from "./purse.tsx";
import { comesOn, iconOf, isLong, isLongName, payTitle, spentLine, waitWords } from "./words.ts";

/** The small parts every page is made of. */

type Look = "pri" | "sec" | "txt" | "dan" | "pay";
export const cls = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

/** While its work is on the way, a button ignores more taps. */
export function Btn({ look, big, icon, children, onClick, submit }: { look: Look; big?: boolean; icon?: IconName; children: ReactNode; onClick?: () => unknown; submit?: boolean }) {
  const working = useRef(false), [busy, setBusy] = useState(false);
  const click = async () => {
    if (working.current || !onClick) return;
    working.current = true;
    try {
      const work = onClick();
      if (!(work instanceof Promise)) return;
      setBusy(true);
      await work;
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return <button type={submit ? "submit" : "button"} className={cls("btn", look, big && "lg")} aria-busy={busy || undefined} onClick={() => void click()}>{icon && <Icon name={icon} />}<span>{children}</span></button>;
}
export const LinkBtn = ({ to, look, big, icon, children }: { to: Path; look: Look; big?: boolean; icon?: IconName; children: ReactNode }) => <Link to={to} className={cls("btn", look, big && "lg")}>{icon && <Icon name={icon} />}<span>{children}</span></Link>;
/** Signing in happens on WorkOS's own page, so this one really leaves. */
export const SignIn = ({ look, children }: { look: Look; children: ReactNode }) => <a className={cls("btn", look)} href="/login"><span>{children}</span></a>;
export const IconBtn = ({ label, icon, onClick, look = "" }: { label: string; icon: IconName; onClick: () => void; look?: string }) => <button type="button" className={cls("icb", look)} aria-label={label} title={label} onClick={onClick}><Icon name={icon} /></button>;

export const Sec = ({ title, art, figure, children, look, tag: Tag = "h2" }: { title: string; art?: ReactNode; figure?: ReactNode; children: ReactNode; look?: string; tag?: "h2" | "h3" }) => (
  <section className={cls("sec", look)}>
    <header className="sh">{art && <span className="ob">{art}</span>}<Tag>{title}</Tag>{figure && <b className="num">{figure}</b>}</header>
    <div className="sb">{children}</div>
  </section>
);
export const thing = (name: ThingName) => <Thing name={name} />;

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return <label className="f" htmlFor={id}><span>{label}</span><input id={id} type="text" autoComplete="off" data-empty={input.type === "date" && input.value === "" ? "" : undefined} {...input} /></label>;
}
export function MoneyField({ label, currency, ...input }: { label: string; currency: string } & InputHTMLAttributes<HTMLInputElement>) {
  const d = decimals(currency);
  return <Field label={label} inputMode={d ? "decimal" : "numeric"} maxLength={16} placeholder={d ? `0.${"0".repeat(d)}` : "0"} {...input} />;
}
export function Pick({ label, options, value, onChange }: { label: string; options: readonly (readonly [string, string])[]; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return <label className="f" htmlFor={id}><span>{label}</span><select id={id} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>;
}
export const Switch = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => <label className="sw"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>;

export const Blank = ({ art, title, children, tag: Tag = "h2" }: { art: ReactNode; title: string; children: ReactNode; tag?: "h1" | "h2" }) => <div className="blank">{art}<Tag>{title}</Tag>{children}</div>;

/** One line of the book, with its pencil and bin. `full` also shows the rule behind it. */
export function Entry({ e, full }: { e: EntryRow; full?: boolean }) {
  const { s, act, open, tap, note, gone } = useApp(), currency = s!.user.currency, amount = format(e.amount, currency), income = e.bucket === "income";
  const remove = () => tap(async () => { await act("remove", { id: e.id }); gone.add(e.id); note(`${e.name} deleted.`); });
  const restore = () => tap(async () => { await act("restore", { id: e.id }); note("Put back."); });
  return (
    <li className={cls("it two", e.deleted && "undone", isLong(amount) && "lg", isLongName(e.name) && "far")}>
      <span className="ii"><Icon name={iconOf(e)} /></span>
      <div className="im"><b>{e.name}</b>
        <small>{e.category}{e.cash && <> <em className="tag am">cash</em></>}{e.receipt && <> <em className="tag">receipt saved</em></>}
          {full && <><br />{e.deleted ? "Deleted" : e.reason ? `${e.rule}: “${e.reason}”` : e.rule}</>}</small></div>
      <b className={cls("num ia", income && "in")}>{income && "+"}{amount}</b>
      <div className="iact">{e.deleted ? <Btn look="txt" onClick={restore}>Put back</Btn> : <><IconBtn label={`Edit ${e.name}`} icon="edit" onClick={() => open({ kind: "entry", id: e.id })} /><IconBtn label={`Delete ${e.name}`} icon="bin" onClick={() => void remove()} /></>}</div>
    </li>
  );
}

export const Meter = ({ of, spent }: { of: number; spent: number }) => <div className="meter"><i style={{ width: `${of ? Math.min(100, (spent / of) * 100) : 0}%` }} /></div>;

export function useMood() {
  const { cheer } = useApp(), s = usePurse(), now = useNow(s.waiting?.endsAt ?? null), p = s.plan;
  return (p.short && !p.askPayday) || p.over ? "worried" : cheer ? "happy" : s.waiting && now < s.waiting.endsAt! ? "sleep" : "awake";
}

export function Today() {
  const { plan: p, user: { currency } } = usePurse(), mood = useMood(), left = format(p.left, currency);
  return (
    <Sec title="Left today" look="today">
      <div className="nowt"><p className={cls("huge num", isLong(left) && "lg")}>{left}</p>{!isLong(left) && <Buddy mood={mood} />}</div>
      <p className={cls("mut", (p.short > 0 || p.over > 0) && "own")}>{spentLine(p, currency)}</p><Meter of={p.daily} spent={p.spentToday} />
    </Sec>
  );
}

export function WaitCard({ size = 116 }: { size?: number }) {
  const { act, open, tap } = useApp(), s = usePurse(), w = s.waiting, now = useNow(w?.endsAt ?? null);
  if (!w) return null;
  const left = Math.max(0, w.endsAt! - now), over = !left, minutes = w.waitMinutes ?? 0, whole = s.user.demo ? 20_000 : minutes * 60_000;
  return (
    <section className={cls("wait", over && "over")} aria-label="Waiting">
      {over ? <span className="tick"><Icon name="check" /></span> : <Ring size={size} left={whole ? Math.min(1, left / whole) : 0} time={clockText(left)} />}
      <div className="wt"><h2>{over ? "The wait is over" : "Sleeping on it"}</h2><p className="big num">{format(w.amount, s.user.currency)}</p><p>{w.name}</p>
        {!over && s.user.demo && <p className="mut">20 seconds, shortened for the demo. Normally {waitWords(minutes)}.</p>}
      </div>
      <div className="row">{over ? <Btn look="pri" onClick={() => open({ kind: "done" })}>Decide now</Btn> : <><Btn look="sec" onClick={() => open({ kind: "urgent" })}>It’s urgent</Btn><Btn look="sec" onClick={() => tap(() => act("answer", { id: w.id, action: "drop" }))}>Never mind</Btn></>}</div>
    </section>
  );
}
export function clockText(ms: number): string {
  const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

export function PayCard() {
  const { act, open, tap, note } = useApp(), s = usePurse();
  if (!s.pay || s.pay.later) return null;
  return (
    <section className="wait payq" aria-label="Payday"><span className="tick"><Icon name="inn" /></span><div className="wt"><h2>{payTitle(s.pay.day, s.today)}</h2><p>Is your pay in?</p></div>
      <div className="row"><Btn look="pri" onClick={() => open({ kind: "pay" })}>Yes, it came in</Btn><Btn look="sec" onClick={() => tap(async () => { await act("pay.later"); note("Okay. I’ll ask again tomorrow."); })}>Not yet</Btn><LinkBtn look="txt" to="/settings">Change payday</LinkBtn></div></section>
  );
}

export function NextBills() {
  const s = usePurse(), list = s.bills.filter((b) => !b.paused).slice(0, 3);
  return (
    <Sec title="Next bills">
      {list.length ? <ul className="mini">{list.map((b) => <li key={b.id} className="wc"><Leaf day={b.nextDue} look={b.late.length ? "am" : ""} /><span>{b.name}<small>{b.late.length ? `${comesOn(b.nextDue, s.today)}, not marked paid` : comesOn(b.nextDue, s.today).replace(/^t/, "T")}</small></span><b className="num">{format(b.amount, s.user.currency)}</b></li>)}</ul> : <p className="mut">No bills are waiting.</p>}
    </Sec>
  );
}
export const Kept = () => { const s = usePurse(); return s.kept.total > 0 && <p className="kept"><Icon name="save" /><span>You have kept <b className="num">{format(s.kept.total, s.user.currency)}</b> this month by waiting.</span></p>; };
