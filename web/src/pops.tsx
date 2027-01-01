import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { addDays, localDay, monthTitle, shortDay } from "../../shared/days.ts";
import { CATEGORIES } from "../../shared/categories.ts";
import { format, parse } from "../../shared/money.ts";
import { dailyIfTaken } from "../../server/engine/plan.ts";
import { checkup } from "../../server/extras/checkup.ts";
import { api, type BillRow, type MonthReport, sayOf } from "./api.ts";
import { Buddy, Icon, Jar, Leaf, Thing } from "./art.tsx";
import { go } from "./nav.tsx";
import { Btn, Field, IconBtn, MoneyField, Pick, SignIn, Switch } from "./parts.tsx";
import { useApp, usePurse, type DraftBill, type Pop, zone } from "./purse.tsx";
import { checkupLines, dailyChange, earliestPay, isLong, isLongName, parseBalance, planPaid, planWith, planWithPay, shortLine, topCategories, typed, waitWords } from "./words.ts";

/** Every pop-up. Each one can be closed with its ×, with Esc, and by pressing beside it. */

const FOCUS = "a[href],button,input,select";
function Dialog({ title, look, close, children }: { title: string; look: string; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    const all = box.current!, first = all.querySelector<HTMLElement>("input,select,.btn.pri") ?? all.querySelector<HTMLElement>("button")!;
    // On a phone the keyboard would jump up over the words, so there the window itself gets the focus.
    (matchMedia("(pointer: coarse)").matches ? all : first).focus({ preventScroll: true });
  }, []);
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); return close(); }
    if (e.key !== "Tab") return;
    const all = [...box.current!.querySelectorAll<HTMLElement>(FOCUS)], at = all.indexOf(document.activeElement as HTMLElement), end = e.shiftKey ? at <= 0 : at === all.length - 1;
    if (end) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0]?.focus(); }
  };
  return (
    <div className="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className={`dlg p-${look}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={box} onKeyDown={key}><header><h2 id={id}>{title}</h2><IconBtn label="Close" icon="x" onClick={close} /></header><div className="dbody">{children}</div></div>
    </div>
  );
}

/** Something the form itself finds wrong, before asking the server. Its words are shown as they are. */
class Wrong extends Error {}
function need<T>(value: T | null | "", say: string): T {
  if (value === null || value === "") throw new Wrong(say);
  return value;
}
/** Runs a pop-up's work once at a time and shows a problem under its buttons: `form` for its main button and Enter, `doing` for the other buttons. */
function useWork() {
  const [wrong, setWrong] = useState(""), working = useRef(false);
  const doing = (work: () => Promise<unknown>) => async () => {
    if (working.current) return;
    working.current = true;
    setWrong("");
    try {
      await work();
    } catch (e) {
      setWrong(e instanceof Wrong ? e.message : sayOf(e));
    } finally {
      working.current = false;
    }
  };
  const form = (work: () => Promise<unknown>) => (e: FormEvent) => { e.preventDefault(); void doing(work)(); };
  return { doing, form, error: <p className="ferr" role="alert">{wrong}</p> };
}

const Cancel = ({ children = "Cancel" }: { children?: ReactNode }) => { const { close } = useApp(); return <Btn look="txt" onClick={close}>{children}</Btn>; };
/** After a decision the conversation shows what was recorded, with a happy purse when it was a yes. */
function useDecide() {
  const { act, close, setCheer } = useApp();
  return async (id: number, action: string, more: object = {}) => {
    await act("answer", { id, action, ...more });
    close();
    go("/talk");
    if (action !== "wait" && action !== "drop") setTimeout(() => setCheer(true));
  };
}

function Ask() {
  const { s, open } = useApp(), decide = useDecide(), { doing, error } = useWork(), a = s?.asking;
  if (!s || !a) return null;
  const m = (n: number) => format(n, s.user.currency), d = a.decision, wait = s.user.waitMinutes, no = <Btn look="txt" onClick={doing(() => decide(a.id, "drop"))}>Never mind</Btn>;
  const head = <div className="aq"><p className="askq">{a.name}</p><p className="big num">{m(a.amount)}</p></div>;
  if (d.kind === "fits") return <div className="ask fit">{head}<p className="say">{a.lines.join(" ")}</p><div className="opts"><Btn look="pri" onClick={doing(() => decide(a.id, "take"))}>Take it</Btn>{no}</div>{error}</div>;
  return (
    <div className="ask">{head}
      <div className="hit"><div><small>Daily amount now</small><b className="num">{m(d.dailyNow)}</b></div><div className="to"><small>If you take it</small><b className="num">{m(d.dailyIfTaken)}</b></div></div>
      <p className="say">{a.lines.join(" ")}</p>
      {a.past && <blockquote><Buddy /><div><small>What you said last time, {shortDay(a.past.day)}</small>{a.past.said && `“${a.past.said}” `}{a.past.end}</div></blockquote>}
      <div className="opts">{!s.waiting && <Btn look="pri" icon="clock" onClick={doing(() => decide(a.id, "wait"))}>{wait ? `Wait ${waitWords(wait)}` : "Think again, then decide"}</Btn>}{d.part !== null && d.part < a.amount && <Btn look="sec" onClick={doing(() => decide(a.id, "part", { part: d.part }))}>Take {m(d.part)} now</Btn>}<Btn look="sec" onClick={() => open({ kind: "urgent" })}>It’s urgent</Btn>{no}</div>
      {s.waiting && <p className="mut">You are already waiting on {s.waiting.name}. Finish that one before starting another wait.</p>}{error}
    </div>
  );
}

function Done() {
  const { s, close } = useApp(), decide = useDecide(), { doing, error } = useWork(), w = s?.waiting;
  if (!s || !w) return null;
  const m = (n: number) => format(n, s.user.currency), d = w.decision, touches = d.kind === "wait" && Object.values(d.touches as unknown as Record<string, number>).some((n) => n > 0);
  const say = d.kind === "fits" ? `Still want it? It fits today’s amount now, with ${m(d.leftAfter)} left.` : touches ? `Still want it? ${w.lines.at(-1)}` : `Still want it? Taking it makes each day until payday ${m(d.dailyIfTaken)} instead of ${m(d.dailyNow)}.`;
  return <><div className="mid"><Buddy /></div><div className="ask"><div className="aq"><p className="askq">{w.name}</p><p className="big num">{m(w.amount)}</p></div><p className="say">{say}</p><div className="opts"><Btn look="pri" onClick={doing(() => decide(w.id, "keep"))}>I don’t need it now</Btn><Btn look="sec" onClick={doing(() => decide(w.id, "take"))}>Take it</Btn><Btn look="txt" onClick={close}>Decide later</Btn></div>{error}</div></>;
}

function Urgent() {
  const { s, open, close } = useApp(), decide = useDecide(), [why, setWhy] = useState(""), { form, error } = useWork(), w = s?.asking ?? s?.waiting;
  if (!s || !w) return null;
  const submit = form(() => decide(w.id, "urgent", { reason: need(why.trim(), "Add a few words first, so I can remind you next time.") }));
  return <form noValidate onSubmit={submit}><p>{w.name}, <b className="num">{format(w.amount, s.user.currency)}</b>. No wait. Tell me why, so I remember.</p><Field label="Why now?" maxLength={140} placeholder="Mine broke and I need them for work" value={why} onChange={(e) => setWhy(e.target.value)} /><div className="opts"><Btn look="pri" submit>Take it now</Btn><Btn look="txt" onClick={() => (s.asking ? open({ kind: "ask" }) : close())}>Go back</Btn></div>{error}</form>;
}

function Afford() {
  const { act, open } = useApp(), { currency } = usePurse().user, [name, setName] = useState(""), [amount, setAmount] = useState(""), { form, error } = useWork();
  const submit = form(async () => { const say = "Add what it is and an amount above zero."; await act("check", { name: need(name.trim(), say), amount: need(parse(amount, currency), say) }); open({ kind: "ask" }); });
  return <form noValidate onSubmit={submit}><Field label="What is it?" maxLength={40} placeholder="New headphones" value={name} onChange={(e) => setName(e.target.value)} /><MoneyField label="How much?" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} /><div className="opts"><Btn look="pri" submit>Check my plan</Btn><Cancel /></div>{error}</form>;
}

function EditEntry({ id }: { id: number }) {
  const { act, close, note, gone } = useApp(), s = usePurse(), e = s.entries.find((x) => x.id === id), { currency } = s.user, [name, setName] = useState(e?.name ?? ""), [amount, setAmount] = useState(e ? typed(e.amount, currency) : ""), [category, setCategory] = useState(e?.category ?? "Other"), [cash, setCash] = useState(e?.cash ?? false), { form, doing, error } = useWork();
  if (!e) return null;
  const submit = form(async () => { const say = "Add a name and an amount above zero."; await act("edit", { id, name: need(name.trim(), say), amount: need(parse(amount, currency), say), category, cash }); close(); note("Changes saved."); });
  const remove = doing(async () => { await act("remove", { id }); gone.add(id); close(); note(`${e.name} deleted.`); });
  return (
    <form noValidate onSubmit={submit}><Field label="What for" maxLength={40} value={name} onChange={(x) => setName(x.target.value)} /><MoneyField label="Amount" currency={currency} value={amount} onChange={(x) => setAmount(x.target.value)} /><Pick label="Category" options={[...new Set([...CATEGORIES, "Bills", "Money in", e.category])].map((c): [string, string] => [c, c])} value={category} onChange={setCategory} /><Switch label="Paid in cash" on={cash} onChange={setCash} />
      {e.receipt && <a className="btn txt" href={`/api/file/${id}`} target="_blank" rel="noreferrer"><span>Open the receipt</span></a>}
      <p className="mut">The old version stays in your history.</p><div className="opts"><Btn look="pri" submit>Save changes</Btn><Btn look="dan" onClick={remove}>Delete</Btn><Cancel /></div>{error}</form>
  );
}

const KINDS = [["bill", "Bill"], ["sub", "Subscription"]] as const;
function BillForm({ bill, currency, today, saveAs, more }: { bill: DraftBill | BillRow | undefined; currency: string; today: string; saveAs: (b: Omit<DraftBill, "id">) => Promise<unknown>; more: ReactNode }) {
  const [name, setName] = useState(bill?.name ?? ""), [amount, setAmount] = useState(bill ? typed(bill.amount, currency) : ""), [due, setDue] = useState(bill?.nextDue ?? addDays(today, 6)), [kind, setKind] = useState<"bill" | "sub">(bill?.kind ?? "bill"), { form, error } = useWork();
  const submit = form(async () => {
    const say = "Add a name, a date and an amount above zero.", b = { name: need(name.trim(), say), amount: need(parse(amount, currency), say), nextDue: need(due, say), kind };
    if (due < today && due !== bill?.nextDue) throw new Wrong("Choose a date from today on.");
    if (due > addDays(today, 366)) throw new Wrong("Choose a date within a year.");
    await saveAs(b);
  });
  return (
    <form noValidate onSubmit={submit}><Field label="Name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><MoneyField label="Amount" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} /><Field label="Next due" type="date" min={bill && bill.nextDue < today ? bill.nextDue : today} max={addDays(today, 366)} value={due} onChange={(e) => setDue(e.target.value)} /><Pick label="Type" options={KINDS} value={kind} onChange={(k) => setKind(k as "bill" | "sub")} />
      <div className="opts"><Btn look="pri" submit>{bill ? "Save changes" : "Add bill"}</Btn>{more}<Cancel /></div>{error}</form>
  );
}
function EditBill({ id }: { id: number | undefined }) {
  const { act, close, note, open, tap } = useApp(), s = usePurse(), b = s.bills.find((x) => x.id === id), done = (what: string, more: object, said: string) => () => tap(async () => { await act(what, { id, ...more }); close(); note(said); });
  return <BillForm bill={b} currency={s.user.currency} today={s.today} saveAs={async (to) => { await act(b ? "bill.edit" : "bill.add", { ...to, ...(b ? { id } : {}) }); close(); note("Bill saved. Your plan is updated."); }}
    more={b && <>{b.paused ? <Btn look="sec" onClick={done("bill.pause", { paused: false }, "Back in your plan.")}>Put back in my plan</Btn> : <Btn look="sec" onClick={() => open({ kind: "paid", id: b.id })}>Mark paid</Btn>}<Btn look="dan" onClick={done("bill.remove", {}, `${b.name} deleted.`)}>Delete</Btn></>} />;
}
function EditDraft({ id }: { id: number | undefined }) {
  const { draft, setDraft, close } = useApp(), b = draft.bills.find((x) => x.id === id), today = localDay(Date.now(), zone), put = (bills: DraftBill[]) => { setDraft({ ...draft, bills }); close(); };
  return <BillForm bill={b} currency={draft.currency} today={today} saveAs={(to) => { put(b ? draft.bills.map((x) => (x.id === id ? { ...to, id: x.id } : x)) : [...draft.bills, { ...to, id: Math.max(0, ...draft.bills.map((x) => x.id)) + 1 }]); return Promise.resolve(); }} more={b && <Btn look="dan" onClick={() => put(draft.bills.filter((x) => x.id !== id))}>Delete</Btn>} />;
}

function Paid({ id }: { id: number }) {
  const { act, close, note } = useApp(), s = usePurse(), b = s.bills.find((x) => x.id === id), { currency } = s.user, [amount, setAmount] = useState(b ? typed(b.amount, currency) : ""), [day, setDay] = useState(s.today), { form, error } = useWork();
  if (!b) return null;
  const minor = parse(amount, currency), known = minor !== null && day !== "" && day <= s.today;
  const submit = form(async () => {
    const paid = need(minor, "Add what you paid.");
    if (!day || day > s.today) throw new Wrong("Choose today or an earlier date.");
    const now = await act("bill.pay", { id, amount: paid, day });
    close();
    note(`${b.name} paid, ${format(paid, currency)}. ${dailyChange(s.plan, now.plan, currency)}`);
  });
  return <form noValidate onSubmit={submit}><div className="lead2"><Leaf day={b.nextDue} look={b.late.length ? "am" : ""} /><p>{b.late.length ? "It was" : "It is"} due {shortDay(b.nextDue)}.</p></div><div className="grid2"><MoneyField label="What you paid" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} /><Field label="Paid on" type="date" max={s.today} value={day} onChange={(e) => setDay(e.target.value)} /></div><p className="effl">{known && dailyChange(s.plan, planPaid(s, b, minor, day), currency)}</p><div className="opts"><Btn look="pri" submit>Yes, it’s paid</Btn><Btn look="sec" onClick={close}>Not yet</Btn></div>{error}</form>;
}

function Pay() {
  const { act, close, setCheer } = useApp(), s = usePurse(), { currency } = s.user, last = s.entries.find((e) => e.pay && !e.deleted), [amount, setAmount] = useState(last ? typed(last.amount, currency) : ""), [day, setDay] = useState(s.today), { form, error } = useWork(), minor = parse(amount, currency), asked = s.pay?.day;
  const after = minor !== null && day && day <= s.today ? planWithPay(s, minor, day) : null;
  const submit = form(async () => {
    const got = need(minor, "Add how much came in.");
    if (!day || day > s.today) throw new Wrong("Choose today or an earlier date.");
    if (asked && day < earliestPay(asked)) throw new Wrong(`Choose ${shortDay(earliestPay(asked))} or later for this payday.`);
    await act("pay", { amount: got, day });
    close();
    go("/talk");
    setTimeout(() => setCheer(true));
  });
  return <form noValidate onSubmit={submit}><div className="mid"><Thing name="inn" /></div><div className="grid2"><MoneyField label="How much" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} /><Field label="Came in on" type="date" max={s.today} value={day} onChange={(e) => setDay(e.target.value)} /></div><p className="effl">{after && (after.short ? shortLine(after, currency) : `You’ll have ${format(after.daily, currency)} a day until ${shortDay(after.payday)}.`)}</p><div className="opts"><Btn look="pri" submit>Write it down</Btn><Cancel /></div>{error}</form>;
}

function Balance() {
  const { act, close, note, open } = useApp(), s = usePurse(), { currency } = s.user, m = (n: number) => format(n, currency), [text, setText] = useState(""), { form, error } = useWork(), b = s.bills.find((x) => !x.paused), owed = b && b.nextDue <= s.today ? b : null, given = parseBalance(text, currency), gap = given === null ? 0 : given - s.plan.balance;
  const submit = form(async () => { const now = await act("balance", { amount: need(given, "Add the amount your bank shows. It can be 0.") }); close(); note(`Balance saved. ${dailyChange(s.plan, now.plan, currency)}`); });
  return <form noValidate onSubmit={submit}><p>I have <b className="num">{m(s.plan.balance)}</b> written down for your account.</p>{owed && <div className="hint"><p>Already paid {owed.name}? Mark it paid first, so it isn’t counted twice.</p><Btn look="sec" onClick={() => open({ kind: "paid", id: owed.id })}>Mark it paid</Btn></div>}<MoneyField label="What your bank shows now" currency={currency} value={text} onChange={(e) => setText(e.target.value)} /><p className="effl">{given !== null && `${gap ? `That is ${m(Math.abs(gap))} ${gap < 0 ? "less" : "more"} than I have.` : "That is what I have too."} ${dailyChange(s.plan, planWith(s, { balance: given }), currency)}`}</p><div className="opts"><Btn look="pri" submit>Save my balance</Btn><Cancel /></div>{error}</form>;
}

function Goal({ id }: { id: number | undefined }) {
  const { act, close, note } = useApp(), s = usePurse(), g = s.goals.find((x) => x.id === id), { currency } = s.user, [name, setName] = useState(g?.name ?? ""), [target, setTarget] = useState(g ? typed(g.target, currency) : ""), { form, doing, error } = useWork();
  const submit = form(async () => { const say = "Add a name and a target above zero."; await act(g ? "goal.edit" : "goal.add", { ...(g ? { id } : {}), name: need(name.trim(), say), target: need(parse(target, currency), say) }); close(); note("Goal saved."); });
  return <form noValidate onSubmit={submit}><div className="mid"><Jar percent={g ? (g.saved / g.target) * 100 : 0} /></div><Field label="Saving for" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><MoneyField label="Target" currency={currency} value={target} onChange={(e) => setTarget(e.target.value)} /><div className="opts"><Btn look="pri" submit>{g ? "Save changes" : "Add goal"}</Btn>{g && <Btn look="dan" onClick={doing(async () => { await act("goal.remove", { id }); close(); note("Goal deleted. The money is still in your account."); })}>Delete</Btn>}<Cancel /></div>{error}</form>;
}
function Move({ id }: { id: number }) {
  const { act, close, note } = useApp(), s = usePurse(), g = s.goals.find((x) => x.id === id), { currency } = s.user, m = (n: number) => format(n, currency), [text, setText] = useState(""), { form, doing, error } = useWork(), minor = parse(text, currency);
  if (!g) return null;
  const move = (sign: 1 | -1) => async () => { const now = await act("goal.move", { id, amount: sign * need(minor, "Add an amount above zero.") }); close(); note(`Moved. Your daily amount is now ${m(now.plan.daily)}.`); };
  return <form noValidate onSubmit={form(move(1))}><div className="mid"><Jar percent={(g.saved / g.target) * 100} /></div><p>There is <b className="num">{m(g.saved)}</b> in this goal.{g.elsewhere > 0 && ` ${m(g.aside)} of it is in this account.`}</p><MoneyField label="Amount" currency={currency} value={text} onChange={(e) => setText(e.target.value)} /><p className="mut">{minor !== null && `Putting this in makes your daily amount ${m(dailyIfTaken(s.plan, minor))}. It is ${m(s.plan.daily)} now.`}</p><div className="opts"><Btn look="pri" submit>Put in savings</Btn><Btn look="sec" onClick={doing(move(-1))}>Take out</Btn><Cancel /></div>{error}</form>;
}
function Trip({ id }: { id: number | undefined }) {
  const { act, close, note } = useApp(), s = usePurse(), t = s.trips.find((x) => x.id === id), { currency } = s.user, [name, setName] = useState(t?.name ?? ""), [items, setItems] = useState(t?.items ?? ""), [amount, setAmount] = useState(t ? typed(t.amount, currency) : ""), [cost, setCost] = useState(""), { form, doing, error } = useWork();
  const submit = form(async () => {
    const say = "Add a name and an amount above zero.", to = { name: need(name.trim(), say), items: items.trim(), amount: need(parse(amount, currency), say) }, real = cost.trim() ? need(parseBalance(cost, currency), "Type what it cost as a number.") : null;
    if (!t) await act("trip.add", to);
    else if (to.name !== t.name || to.items !== t.items || to.amount !== t.amount) await act("trip.edit", { id, ...to });
    if (t && real !== null) await act("trip.finish", { id, cost: real });
    close();
    note(real === null ? "Trip saved." : "Trip finished. What was left is back in your plan.");
  });
  return <form noValidate onSubmit={submit}><Field label="Trip" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><Field label="What you’ll get" maxLength={80} value={items} onChange={(e) => setItems(e.target.value)} /><MoneyField label="Set aside" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} />{t && !t.closed && <MoneyField label="What it really cost" currency={currency} value={cost} onChange={(e) => setCost(e.target.value)} />}<div className="opts"><Btn look="pri" submit>{t ? "Save changes" : "Add trip"}</Btn>{t && <Btn look="dan" onClick={doing(async () => { await act("trip.remove", { id }); close(); note("Trip deleted."); })}>Delete</Btn>}<Cancel /></div>{error}</form>;
}

const SHOPS = ["Corner Hardware", "Sunrise Pharmacy", "City Water"];
function AddReceipt() {
  const { setReceipt } = useApp(), { user } = usePurse(), [reading, setReading] = useState(false), file = useRef<HTMLInputElement>(null), { doing, error } = useWork();
  const read = (work: () => ReturnType<typeof api.sample>) => doing(async () => { setReading(true); try { setReceipt(await work()); } finally { setReading(false); } });
  return (
    <>{user.demo ? <><p>In the demo, choose a sample. Sign in to add your own picture or PDF.</p><div className="samples">{SHOPS.map((shop, n) => <button type="button" key={shop} onClick={() => void read(() => api.sample(n))()}><Icon name="bill" /><span>{shop}</span></button>)}</div></>
      : <><p>Choose a picture or PDF of the receipt.</p><input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(() => api.picture(f))(); }} /><div className="samples"><button type="button" onClick={() => file.current?.click()}><Icon name="clip" /><span>Choose a file</span></button></div></>}
      <p className="mut" role="status">{reading ? "Reading the receipt…" : "Hide account numbers you don’t want read. Pictures are read by an AI service."}</p><div className="opts"><Cancel /></div>{error}</>
  );
}
function CheckReceipt() {
  const { receipt: r, act, close, note } = useApp(), { user: { currency } } = usePurse(), [name, setName] = useState(r?.to ?? ""), [amount, setAmount] = useState(r?.amount && !r.otherCurrency ? typed(r.amount, currency) : ""), { form, error } = useWork();
  if (!r) return null;
  const submit = form(async () => { const say = "Add what it was for and the amount."; await act("receipt", { file: r.file, day: r.day, name: need(name.trim(), say), amount: need(parse(amount, currency), say) }); close(); note("Receipt saved."); });
  return <form noValidate onSubmit={submit}><div className="rc"><div className="paper" role="img" aria-label="What I read on the receipt"><b>Transfer receipt</b><p className="num">{r.amount && !r.otherCurrency ? format(r.amount, currency) : "?"}</p><small>{r.to && <>To: {r.to}<br /></>}{shortDay(r.day)}{r.fee > 0 && <><br />Fee: {format(r.fee, currency)}</>}</small></div><div><Field label="What was it for?" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><MoneyField label="Amount I read" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} /></div></div>{r.otherCurrency && <p className="mut">This receipt is in {r.otherCurrency}. Type what it was in {currency}.</p>}<div className="opts"><Btn look="pri" submit>Save it</Btn><Cancel>Don’t save</Cancel></div>{error}</form>;
}

const Mic = () => { const { close } = useApp(); return <><p>PurseTalk can’t hear you until your browser allows it.</p><ol><li>Tap the icon beside the web address.</li><li>Find Microphone and choose Allow.</li><li>Come back and press record.</li></ol><div className="opts"><Btn look="pri" onClick={() => { close(); go("/talk"); }}>Try again</Btn><Btn look="sec" onClick={() => { close(); go("/talk"); setTimeout(() => document.getElementById("say")?.focus()); }}>Type instead</Btn></div></>; };
function Delete() {
  const { forgotten, close } = useApp(), [word, setWord] = useState(""), { form, error } = useWork();
  const submit = form(async () => { if (word !== "DELETE") throw new Wrong("Type DELETE in capitals to confirm."); const done = await api.forget(); forgotten(done.memory && done.signIn ? "Everything was deleted." : "Your purse and its key are deleted. The last copies elsewhere are being removed now."); });
  return <form noValidate onSubmit={submit}><div className="mid"><Thing name="key" /></div><p>Entries, bills, goals, receipts, reports and your sign-in are removed. Your file key is destroyed, so saved receipts and reports can’t be opened again. This can’t be undone.</p><Field label="Type DELETE to confirm" autoCapitalize="characters" value={word} onChange={(e) => setWord(e.target.value)} /><div className="opts"><Btn look="dan" submit>Delete my data</Btn><Btn look="sec" onClick={close}>Keep my data</Btn></div>{error}</form>;
}
function Limit() {
  const { s, close } = useApp();
  return <><div className="mid"><Buddy mood="sleep" /></div><p>{s?.user.demo ? "Demo visitors get" : "You get"} {s?.talk.limit} messages a day. You can still use every screen and write things down with the form.</p><div className="opts"><Btn look="pri" onClick={() => { close(); go("/talk"); }}>Use the form</Btn>{s?.user.demo && <SignIn look="sec">Sign in</SignIn>}<Btn look="txt" onClick={close}>Close</Btn></div></>;
}

function CheckUp() {
  const { act, close, note } = useApp(), s = usePurse(), { currency } = s.user, m = (n: number) => format(n, currency), c = checkup(s.bills), { form, error } = useWork();
  const [paused, setPaused] = useState<ReadonlySet<number>>(() => new Set(c.rows.filter((b) => b.paused).map((b) => b.id))), says = checkupLines(s, paused);
  const choose = (id: number, pause: boolean) => setPaused((old) => { const now = new Set(old); if (pause) now.add(id); else now.delete(id); return now; });
  const submit = form(async () => { const ids = c.rows.map((b) => b.id), now = await act("check-up", { pause: ids.filter((id) => paused.has(id)), keep: ids.filter((id) => !paused.has(id)) }); close(); note(says.result ? `Saved. ${dailyChange(s.plan, now.plan, currency)}` : "Nothing changed. Good to know you still want them."); });
  return (
    <form noValidate onSubmit={submit}><div className="ckh"><p className={`big num${m(c.year).length > 11 ? " lg" : ""}`}>{m(c.year)} <span className="nb">a year</span></p><p>{c.active} {c.active === 1 ? "subscription" : "subscriptions"}, <span className="num">{m(c.month)}</span> a month</p></div>
      <ul className="subs">{c.rows.map((b) => <li key={b.id} className={[isLong(m(b.year)) || isLongName(b.name) ? "lg far" : "", b.more ? "lg" : ""].join(" ").trim()}><div className="sn"><b>{b.name}</b>{b.more > 0 && <small>Went up from {m(b.was!)}. That is {m(b.more)} more a year.</small>}</div><div className="sp"><b className="num">{m(b.amount)} a month</b><small className="num">{m(b.year)} a year</small></div>
        <div className="seg2" role="group" aria-label={`${b.name}: keep or pause`}><button type="button" aria-pressed={!paused.has(b.id)} onClick={() => choose(b.id, false)}>Keep</button><button type="button" aria-pressed={paused.has(b.id)} onClick={() => choose(b.id, true)}>Pause</button></div></li>)}</ul>
      <div aria-live="polite">{says.result && <div className="ckr"><p>{says.result}</p>{says.cancel.map((l) => <p key={l}>{l}</p>)}</div>}</div>
      <div className="opts"><Btn look="pri" submit>{says.button}</Btn><Cancel>Close</Cancel></div>{error}</form>
  );
}

function MonthlyReport() {
  const { act } = useApp(), { currency } = usePurse().user, m = (n: number) => format(n, currency), [got, setGot] = useState<MonthReport | null>(null), { doing, error } = useWork();
  const load = doing(async () => { setGot(await api.report()); }), first = useRef(load);
  useEffect(() => void first.current(), []);
  if (!got) return <><p className="mut" role="status">Adding up your month…</p>{error}<div className="opts"><Btn look="sec" onClick={load}>Try again</Btn><Cancel>Close</Cancel></div></>;
  if (got.month === null) return <><p>Nothing is written down yet.</p><div className="opts"><Cancel>Close</Cancel></div></>;
  const { month, report: r, saved } = got, kept = r.kept.reduce((n, k) => n + k.amount, 0), line = (name: string, n: number, look = "") => <li key={name} className={look}><span>{name}</span><b className="num">{m(n)}</b></li>;
  const show = (to: string) => doing(async () => { setGot(await api.report(to)); });
  const save = doing(async () => { await act("report", { month }); setGot(await api.report(month)); });
  return (
    <><Pick label="Month" options={got.months.map((x): [string, string] => [x, monthTitle(x)])} value={month} onChange={(to) => void show(to)()} />
      <div className="rpaper"><ul className="torn"><>{line("Money in", r.in, "m")}{line("Money out", r.out, "m")}</>{topCategories(r.categories).map(([name, n], i) => line(name, n, i ? "" : "cut"))}{line("Bills paid", r.bills, "cut")}{line("Kept by waiting", kept, "kept")}</ul></div>
      <p className="locked"><Icon name="lock" /><span>{saved ? "Saved. " : ""}Locked with your own key, then kept in Box. It opens only here, for you.</span></p>
      <div className="opts">{saved ? <a className="btn pri" href={`/api/report/${month}/file`} target="_blank" rel="noreferrer"><span>Open report</span></a> : <Btn look="pri" onClick={save}>Save report</Btn>}<Cancel>Close</Cancel></div>{error}</>
  );
}

export function Pops() {
  const { pop, s, close, act, tap, draft, receipt, opener } = useApp(), shown = pop !== null;
  // Back to the button that opened it, once the page behind can be used again.
  useEffect(() => {
    if (shown) return;
    const from = opener.current;
    opener.current = null;
    if (from?.isConnected) from.focus({ preventScroll: true });
  }, [shown, opener]);
  if (!pop) return null;
  const [title, body, shut] = content(pop);
  return body && <Dialog key={`${pop.kind}${"id" in pop ? pop.id : ""}${receipt ? "read" : ""}`} title={title} look={pop.kind} close={shut ?? close}>{body}</Dialog>;

  function content(p: Pop): [string, ReactNode, (() => void)?] {
    if (p.kind === "draft") return [draft.bills.some((b) => b.id === p.id) ? "Edit bill" : "Add a bill", <EditDraft key="d" id={p.id} />];
    if (!s) return ["", null];
    switch (p.kind) {
      // Closing the question is an answer too: nothing is taken.
      case "ask": return ["You want something extra", s.asking && <Ask />, () => { close(); if (s.asking) void tap(() => act("answer", { id: s.asking!.id, action: "drop" })); }];
      case "afford": return ["Can I afford this?", <Afford key="a" />];
      case "done": return ["The wait is over", s.waiting && <Done />];
      case "urgent": return ["It’s urgent", (s.asking ?? s.waiting) && <Urgent />];
      case "entry": return ["Edit entry", <EditEntry key="e" id={p.id} />];
      case "bill": return [p.id === undefined ? "Add a bill" : "Edit bill", <EditBill key="b" id={p.id} />];
      case "paid": return [`Did you pay ${s.bills.find((b) => b.id === p.id)?.name ?? "it"}?`, <Paid key="p" id={p.id} />];
      case "pay": return ["Your pay came in", <Pay key="y" />];
      case "balance": return ["Correct my balance", <Balance key="l" />];
      case "goal": return [p.id === undefined ? "New goal" : "Edit goal", <Goal key="g" id={p.id} />];
      case "move": return [`Move money: ${s.goals.find((g) => g.id === p.id)?.name ?? ""}`, <Move key="m" id={p.id} />];
      case "trip": return [p.id === undefined ? "Plan a trip" : "Trip budget", <Trip key="t" id={p.id} />];
      case "receipt": return receipt ? ["Is this right?", <CheckReceipt key="c" />] : ["Add a transfer receipt", <AddReceipt key="r" />];
      case "checkup": return ["Subscription check-up", <CheckUp key="u" />];
      case "report": return ["Monthly report", <MonthlyReport key="o" />];
      case "mic": return ["Your microphone", <Mic key="i" />];
      case "delete": return ["Delete all your data?", <Delete key="x" />];
      case "limit": return ["That’s all the talking for today", <Limit key="n" />];
    }
  }
}
