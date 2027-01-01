import { useEffect, useRef, useState } from "react";
import { addDays, daysBetween, localDay, shortDay, when } from "../../shared/days.ts";
import { format } from "../../shared/money.ts";
import type { Path } from "../../shared/paths.ts";
import type { BillRow } from "./api.ts";
import { Buddy, Icon, Jar, Leaf, Ring, Road, Thing, type IconName } from "./art.tsx";
import { go, Link } from "./nav.tsx";
import { Blank, Btn, cls, Entry, Field, IconBtn, LinkBtn, Meter, MoneyField, Pick, Sec, SignIn, Switch, thing, Today, useMood } from "./parts.tsx";
import { newDraft, serverNow, useApp, useNow, usePurse, zone } from "./purse.tsx";
import { balanceUndo, comesOn, COUNTRIES, CURRENCIES, dayCount, dayLabel, dayTotal, greeting, iconOf, isLong, isLongName, keptLine, monthName, NOT_SAID, parseBalance, payTitle, spentLine, topCategories, waitWords, wasDue } from "./words.ts";
import { WAITS } from "../../server/engine/request.ts";

// Outside

export function Front() {
  const also = [["mic", "Writes down what you say", "Spending, income and cash."], ["bill", "Keeps bills safe", "Savings too, set aside first."], ["cart", "Plans your trips", "A budget for each one."], ["list", "Reads transfer receipts", "From a picture."]] as const;
  return (
    <div className="front">
      <section className="hero">
        <div className="pitch"><h1>Talk it over before you spend it</h1><p className="lead">Tell PurseTalk what you earn, spend and owe. It tells you what’s safe to spend today, and asks you to sleep on the big wants.</p><div className="row"><LinkBtn look="pri" big to="/setup">Try it</LinkBtn></div><p className="mut">No sign-up to try. Made-up money, yours for 24 hours. For people aged 18 and over.</p></div>
        <div className="peek" role="img" aria-label="Example: 18 dollars 50 left today, with rent and savings already safe">
          <div className="stuff" aria-hidden="true"><span className="sl"><i /><i /><i /><em /></span><Leaf day="2027-01-01" look="xl" /><svg viewBox="0 0 60 90"><g stroke="#d08f00" strokeWidth="3"><circle cx="24" cy="56" r="21" fill="#f0ab00" /><circle cx="38" cy="26" r="21" fill="#f0ab00" /></g><g fill="none" stroke="#ffcf52" strokeWidth="3"><circle cx="24" cy="56" r="14" /><circle cx="38" cy="26" r="14" /></g></svg></div>
          <svg className="clasp" viewBox="0 0 300 44" preserveAspectRatio="none" aria-hidden="true"><path d="M6 40C40 8 260 8 294 40" fill="none" stroke="#f0ab00" strokeWidth="13" strokeLinecap="round" /></svg><span className="knobs" aria-hidden="true"><i /><i /></span>
          <svg className="face" viewBox="50 88 100 72" aria-hidden="true"><g className="eye"><circle cx="74" cy="112" r="16" fill="#fff" /><circle className="bp" cx="71" cy="112" r="8" /></g><g className="eye"><circle cx="126" cy="112" r="16" fill="#fff" /><circle className="bp" cx="123" cy="112" r="8" /></g><path className="bl" d="M88 138q12 12 24 0" /></svg>
          <h2>Left today</h2><p className="huge num">$18.50</p><Meter of={3000} spent={1150} /><ul><li><Icon name="check" /><span>Rent for Jan 1</span><b>Ready</b></li><li><Icon name="check" /><span>Savings this month</span><b>Safe</b></li></ul>
        </div>
      </section>
      <section className="story"><h2>When you want something big</h2><ol>
        <li><h3><span>1</span>You say it</h3><div className="pic"><q>I want 80 for new headphones.</q></div><p>Speak or type, in your own words.</p></li>
        <li><h3><span>2</span>It checks your plan</h3><div className="pic"><div className="drop"><div><small>A day now</small><b>$30.00</b></div><div><small>If you buy it</small><b>$25.29</b></div></div></div><p>It also reminds you what you said last time.</p></li>
        <li><h3><span>3</span>You sleep on it</h3><div className="pic"><Ring size={84} left={0.62} time="1:52" /><Buddy mood="sleep" /></div><p>Then take it or keep the money. If it’s urgent, skip the wait.</p></li>
      </ol></section>
      <section className="also"><h2>What it does every day</h2><ul>{also.map(([art, title, line]) => <li key={art}><Thing name={art} /><div><h3>{title}</h3><p>{line}</p></div></li>)}</ul></section>
    </div>
  );
}

export const Privacy = () => (
  <div className="narrow prose"><h1>Privacy and terms</h1>
    <h2>What PurseTalk does</h2><p>It plans, records and advises. It never holds or moves your money, and it can’t stop a bank payment.</p>
    <h2>What is kept</h2><p>Your entries, bills, goals and the reasons you give. Recordings are turned into text and not kept.</p>
    <h2>Who helps</h2><p>Fly.io runs the app. Deepgram turns speech into text and back. Google Gemini or OpenRouter reads your notes. Pinecone finds similar past requests. Box stores locked receipts and reports. WorkOS handles sign-in.</p>
    <h2>Taking it back</h2><p>Download or delete everything in Settings. Demo purses are deleted after 24 hours.</p>
    <h2>Terms</h2><p>For people aged 18 and over. PurseTalk is a planning tool. It does not give investment advice.</p>
    <BackBtn /></div>
);
function BackBtn() {
  const { s } = useApp();
  return <LinkBtn look="sec" to={s ? "/home" : "/"}>Back</LinkBtn>;
}
export function Missing() {
  const { s } = useApp();
  return <div className="blank"><Buddy mood="worried" /><h1>This page isn’t here</h1><p>The address may be mistyped, or the page has moved.</p><LinkBtn look="pri" to={s ? "/home" : "/"}>Go to Home</LinkBtn></div>;
}

// Setting up

const Steps = ({ n }: { n: 1 | 2 }) => <><h1>Set up your purse</h1><p className="lead">Step {n} of 2</p><div className="steps" aria-hidden="true"><i className="on" /><i className={n > 1 ? "on" : ""} /></div></>;

export function SetupMoney() {
  const { draft, setDraft, start, tap } = useApp(), [wrong, setWrong] = useState(""), today = localDay(Date.now(), zone);
  const next = () => {
    if (parseBalance(draft.balance, draft.currency) === null) return setWrong("Add what is in your account now. It can be 0.");
    if (!draft.payday || draft.payday <= today || daysBetween(today, draft.payday) > 366) return setWrong("Choose a payday after today, within a year.");
    go("/setup/bills");
  };
  // The example amounts belong to a currency, so they change with it. A person's own never do.
  const currency = (c: string) => setDraft(draft.example ? { ...newDraft(true, c, draft.country), payday: draft.payday } : { ...draft, currency: c });
  return (
    <form noValidate className="narrow" onSubmit={(e) => { e.preventDefault(); next(); }}><Steps n={1} />
      <Sec title="About your money" art={thing("inn")}>
        <div className="grid2"><Pick label="Currency" options={CURRENCIES} value={draft.currency} onChange={currency} /><MoneyField label="In your account now" currency={draft.currency} value={draft.balance} onChange={(e) => setDraft({ ...draft, balance: e.target.value })} />
          <Field label="Next payday" type="date" min={addDays(today, 1)} max={addDays(today, 366)} value={draft.payday} onChange={(e) => setDraft({ ...draft, payday: e.target.value })} /><Pick label="Where you live" options={[[NOT_SAID, "I’d rather not say"], ...COUNTRIES]} value={draft.country} onChange={(country) => setDraft({ ...draft, country })} /></div>
        <p className="ferr" role="alert">{wrong}</p>
      </Sec>
      <div className="row"><Btn look="pri" big submit>Next</Btn><Btn look="txt" onClick={() => tap(start)}>Skip for now</Btn></div>
    </form>
  );
}
export function SetupBills() {
  const { draft, start, tap, open } = useApp(), bills = [...draft.bills].sort((a, b) => a.nextDue.localeCompare(b.nextDue)), m = (n: number) => format(n, draft.currency);
  return (
    <div className="narrow"><Steps n={2} />
      <Sec title="Main bills" art={thing("bill")} figure={<><small>Total</small> {m(bills.reduce((n, b) => n + b.amount, 0))}</>}>
        <p className="mut">{draft.example ? "These are examples. Change them, or add your own." : "Add the ones that come every month, so they’re covered first."}</p>
        {bills.length ? <ul className="mini setb">{bills.map((b) => <li key={b.id} className={cls((isLong(m(b.amount)) || isLongName(b.name)) && "far")}><Leaf day={b.nextDue} /><span>{b.name}<small>{shortDay(b.nextDue)}</small></span><b className="num">{m(b.amount)}</b><IconBtn label={`Edit ${b.name}`} icon="edit" onClick={() => open({ kind: "draft", id: b.id })} /></li>)}</ul> : <p>No bills yet. You can also add them later.</p>}
        <Btn look="sec" icon="plus" onClick={() => open({ kind: "draft" })}>Add a bill</Btn>
      </Sec>
      <div className="row"><Btn look="pri" big onClick={() => tap(start)}>Make my plan</Btn><LinkBtn look="txt" to="/setup">Back</LinkBtn></div>
    </div>
  );
}

// Inside

export function Home() {
  const s = usePurse(), { plan: p, waiting: w, today, user: { currency, zone, name } } = s, now = useNow(w?.endsAt ?? null), over = w && now >= w.endsAt!, m = (n: number) => format(n, currency), mood = useMood(), left = m(p.left), b = s.bills.find((x) => !x.paused);
  const tile = (to: Path, art: React.ReactNode, title: string, big: string, line: string) => <Link className="tile2" to={to}>{art}<span className="tx"><span className="tt">{title}</span><b className={cls("big num", big.length > 11 && "lg")}>{big}</b><span className="tl">{line}</span></span><Icon name="next" /></Link>;
  const inDays = b ? daysBetween(today, b.nextDue) : 0;
  return (
    <>
      <div className="top"><div><h1>{greeting(serverNow(), zone, name)}</h1><p className="lead">{billLine(b, s.pay !== null, p.short > 0, p.payday, today)}</p></div><LinkBtn look="pri" icon="talk" to="/talk">Talk to PurseTalk</LinkBtn></div>
      {s.pay && !s.pay.later && <Strip icon="inn"><b>{payTitle(s.pay.day, today)}.</b> Is your pay in?</Strip>}
      {w && <Strip icon={over ? "check" : "clock"}><b>{w.name}, {m(w.amount)}</b> {over ? "The wait is over. Time to decide." : "You’re sleeping on it."}</Strip>}
      <section className="now"><div className="nowt"><div><h2>Left today</h2><p className="huge num">{left}</p><p className="mut">{spentLine(p, currency)}</p></div>{!isLong(left) && <Buddy mood={mood} />}</div><Meter of={p.daily} spent={p.spentToday} /></section>
      <div className="tiles">
        {b ? tile("/bills", <Leaf day={b.nextDue} look={cls("xl", b.late.length > 0 && "am")} />, "Next bill", m(b.amount), `${b.name}, ${b.late.length ? `was due ${wasDue(b.nextDue, today).replace(/^on /, "")}` : inDays > 1 ? `in ${dayCount(inDays)}` : comesOn(b.nextDue, today)}`) : tile("/bills", <Thing name="bill" />, "Next bill", "None", "Nothing is waiting")}
        {tile("/plan", <Thing name="plan" />, "This month", m(Math.abs(p.safe)), p.short ? (p.askPayday ? "still needed" : "short before payday") : `yours until ${shortDay(p.payday)}`)}
      </div>
    </>
  );
}
const Strip = ({ icon, children }: { icon: IconName; children: React.ReactNode }) => <Link className="strip" to="/talk"><Icon name={icon} /><span>{children}</span><Icon name="next" /></Link>;
function billLine(b: BillRow | undefined, askPay: boolean, short: boolean, payday: string, today: string): string {
  if (!b) return "No bills are waiting.";
  if (b.late.length) return `${b.name} was due ${wasDue(b.nextDue, today)}. Tell me when you’ve paid it.`;
  return `${b.name} is due ${when(b.nextDue, today)}${short ? (askPay ? "." : ". Your plan is short, so check it first.") : b.nextDue < payday ? ", and the money for it is ready." : "."}`;
}

export function Plan() {
  const { open } = useApp(), s = usePurse(), { plan: p, flow, today } = s, { currency } = s.user, m = (n: number) => format(n, currency), total = p.bills + p.savings + p.plans + Math.max(0, p.safe) || 1, short = p.short > 0;
  const rows = [["Bills", p.bills], ["Savings", p.savings], ["Trips", p.plans]] as const, cats = topCategories(flow.categories), trips = s.trips.filter((t) => !t.closed || t.spent > 0);
  const share = (n: number) => { const part = (Math.max(0, n) / total) * 100; return <div className="shr"><span className="share" aria-hidden="true">{part > 0 && <i style={{ width: `${part}%` }} />}</span><small>{Math.round(part)}%</small></div>; };
  const envelope = (n: number, look: string, inner: React.ReactNode) => { const h = 14 + Math.round(Math.sqrt(Math.max(0, n) / total) * 44); return <div className={`env ${look}`}><i className="note n1" style={{ height: h }} /><i className="note n2" style={{ height: Math.round(h * 0.7) }} /><div className="front2">{inner}</div></div>; };
  const spent = <><div className="seg3" aria-hidden="true">{cats.map(([c, n]) => <i key={c} style={{ flex: n }} />)}</div><ul className="leg">{cats.map(([c, n]) => <li key={c}><i /><span>{c}</span><b className="num">{m(n)}</b></li>)}</ul></>;
  const long = isLong(m(flow.received)) || isLong(m(flow.out));
  const card = (look: string, title: string, icon: IconName, small: string, amount: number, body: React.ReactNode) => <section className={cls("sec flow", look, long && "lg")}><header className="sh"><Icon name={icon} /><h2>{title}</h2>{small && <small>{small}</small>}<b className="num">{m(amount)}</b></header><div className="sb">{body}</div></section>;
  const one = flow.in[0];
  return (
    <>
      <div className="top"><h1>{monthName(today)} plan</h1><p className="paypill"><i />{s.pay ? payTitle(s.pay.day, today) : `Next payday is ${shortDay(p.payday)}`}</p></div>
      {s.pay && <section className="askpay"><p>Your pay for {shortDay(s.pay.day)} isn’t written down yet.</p><Btn look="sec" icon="plus" onClick={() => open({ kind: "pay" })}>Add my pay</Btn></section>}
      <div className="flows">
        {card("fin", "Money in", "dn", "", flow.received, flow.in.length > 1 ? <ul className="leg">{flow.in.slice(0, 4).map((e) => <li key={e.id}><span>{e.name}, {dayLabel(e.day, today)}</span><b className="num">{m(e.amount)}</b></li>)}{flow.in.length > 4 && <li><span>Everything else</span><b className="num">{m(flow.in.slice(4).reduce((n, e) => n + e.amount, 0))}</b></li>}</ul> : one ? <span className="pill">{one.name}, <span className="nb">{dayLabel(one.day, today)}</span></span> : <p>Nothing yet.</p>)}
        {card("fout", "Money out", "up", `since ${shortDay(flow.from)}`, flow.out, cats.length ? spent : <p>Nothing spent yet.</p>)}
        {cats.length > 0 && <section className="sec brk"><header className="sh"><h2>What you spent</h2><b className="num">{m(flow.out)}</b></header><div className="sb">{spent}</div></section>}
      </div>
      <Sec title="Where it goes" figure={<><small>{short ? "You have" : "Total"}</small> {m(p.start)}</>} look="wide">
        <ul className={cls("parts", [...rows.map((r) => r[1]), p.safe].some((n) => isLong(m(n))) && "longs")}>
          {rows.map(([name, n], i) => <li key={name}>{envelope(n, `e${i}`, <><span className="pn">{name}</span><b className="num">{m(n)}</b></>)}{share(n)}</li>)}
          <li className={cls("mine", short && "lack")}>{envelope(p.safe, "e3", <><span className="pn">{!short ? "Yours to spend" : p.askPayday ? "Still needed" : "Short by"}</span><b className="num">{m(Math.abs(p.safe))}</b>{!short ? <p>{m(p.daily)} a day for {dayCount(p.days)}, until <span className="nb">{shortDay(p.payday)}</span></p> : !p.askPayday && <p>Pause a bill or move savings back.</p>}</>)}{!short && share(p.safe)}</li>
        </ul>
      </Sec>
      <div className="cols even"><div>
        <Sec title="Trip budgets" figure={m(p.plans)}>
          {trips.length ? <ul className="items">{trips.map((t) => { const left = t.closed ? 0 : Math.max(0, t.amount - t.spent), diff = t.spent - t.amount; return (
            <li key={t.id} className={cls("it", (isLong(m(left)) || isLongName(t.name)) && "lg")}><span className="ii"><Icon name={iconOf(t)} /></span><div className="im"><b>{t.name}</b><small>{t.items || "No list yet"}{t.spent > 0 && <><br />Spent {m(t.spent)} of {m(t.amount)}{t.closed && diff !== 0 && `, ${m(Math.abs(diff))} ${diff > 0 ? "over" : "under"}`}</>}</small></div><b className="num ia">{t.closed ? "Done" : m(left)}</b><div className="iact"><IconBtn label={`Open ${t.name}`} icon="edit" onClick={() => open({ kind: "trip", id: t.id })} /></div></li>); })}</ul> : <p className="mut">Nothing planned. A trip budget keeps money ready for the market or your fares.</p>}
          <Btn look="sec" icon="plus" onClick={() => open({ kind: "trip" })}>Plan a trip</Btn>
        </Sec></div><div><Today /></div></div>
    </>
  );
}

export function Bills() {
  const { act, open, tap, note } = useApp(), s = usePurse(), { today, plan: p, user: { currency } } = s, m = (n: number) => format(n, currency), worry = s.bills.find((b) => b.worried && !b.paused);
  // A payment made on this page keeps its row in place, with a way back, until the page is left.
  const [before] = useState(() => new Set(s.entries.map((e) => e.id))), paid = new Map(s.entries.filter((e) => e.billId !== null && !e.deleted && !before.has(e.id)).map((e) => [e.billId!, e]));
  const list = [...s.bills].sort((a, b) => (paid.get(a.id)?.billDue ?? a.nextDue).localeCompare(paid.get(b.id)?.billDue ?? b.nextDue));
  const state = (b: BillRow) => b.paused ? (b.kind === "sub" && b.nextDue > today ? `Paused. Cancel before ${shortDay(b.nextDue)}` : "Paused in your plan") : paid.has(b.id) ? `Paid. Next due ${shortDay(b.nextDue)}` : b.late.length ? <em className="late">Was due {wasDue(b.nextDue, today).replace(/^on /, "")}</em> : b.nextDue >= p.payday ? `Next due ${shortDay(b.nextDue)}` : `Due ${comesOn(b.nextDue, today)}${p.short ? "" : ", covered"}`;
  const row = (b: BillRow) => { const done = paid.get(b.id), amount = m(done?.amount ?? b.amount); return (
    <li key={b.id} className={cls("it billrow", b.worried && !b.paused && "ask1", b.paused && "undone", done && "paidrow", isLong(amount) && "lg")}>
      {done ? <span className="ii"><Icon name="check" /></span> : <Leaf day={b.nextDue} look={cls("ii", (b.late.length > 0 || b.worried) && "am")} />}
      <div className="im"><b>{b.name}</b><div className="dl"><small>{state(b)}</small>{done ? <Btn look="pay" onClick={() => tap(async () => { await act("remove", { id: done.id }); note(`${b.name} is back on your list.`); })}>Undo</Btn> : !b.paused && daysBetween(today, b.nextDue) < 5 && <Btn look="pay" onClick={() => open({ kind: "paid", id: b.id })}>Mark paid</Btn>}</div>{b.was !== null && !b.paused && !done && <small className="up tag am">Went up from {m(b.was)}</small>}</div>
      <b className="num ia">{amount}</b><div className="iact"><IconBtn label={`Edit ${b.name}`} icon="edit" onClick={() => open({ kind: "bill", id: b.id })} /></div>
    </li>); };
  const group = (kind: BillRow["kind"]) => list.filter((b) => b.kind === kind), monthly = (l: BillRow[]) => <><small>Monthly</small> {m(l.reduce((n, b) => n + (b.paused ? 0 : (paid.get(b.id)?.amount ?? b.amount)), 0))}</>;
  const answer = (how: string, text: string) => () => tap(async () => { await act("bill.worry", { id: worry!.id, answer: how }); note(text); });
  const bills = group("bill"), subs = group("sub");
  if (!s.bills.length) return <Blank art={<Thing name="bill" />} title="No bills yet"><p>Add the ones that come every month so they’re covered first.</p><Btn look="pri" onClick={() => open({ kind: "bill" })}>Add a bill</Btn></Blank>;
  return (
    <>
      <div className="top"><h1>Bills and subscriptions</h1><Btn look="pri" icon="plus" onClick={() => open({ kind: "bill" })}>Add a bill</Btn></div>
      {worry && <section className="worry"><Buddy mood="worried" /><div><h2>Is {worry.name} still worth it?</h2><p>You said you were worried about this one. It is {m(worry.amount)}, due {shortDay(worry.nextDue)}.</p></div><div className="row"><Btn look="sec" onClick={answer("keep", "Kept.")}>Keep it</Btn><Btn look="sec" onClick={answer("pause", "Paused in your plan.")}>Pause in my plan</Btn><Btn look="sec" onClick={answer("aside", "Money stays set aside for it.")}>Set money aside</Btn></div></section>}
      <Road today={today} payday={p.payday} bills={s.bills.filter((b) => !b.paused && b.nextDue < p.payday)} />
      <div className="cols even"><div><Sec title="Bills" figure={monthly(bills)}>{bills.length ? <ul className="items">{bills.map(row)}</ul> : <p className="mut">No bills yet.</p>}</Sec></div>
        <div><Sec title="Subscriptions" figure={monthly(subs)}>{subs.length ? <><ul className="items">{subs.map(row)}</ul><Btn look="sec" onClick={() => open({ kind: "checkup" })}>Check my subscriptions</Btn></> : <p className="mut">No subscriptions yet.</p>}<p className="mut">Pausing changes your plan only. Cancel with the company itself.</p></Sec></div></div>
    </>
  );
}

export function Savings() {
  const { open } = useApp(), s = usePurse(), m = (n: number) => format(n, s.user.currency);
  return (
    <>
      {s.goals.length ? <><div className="top"><h1>Savings</h1><Btn look="pri" icon="plus" onClick={() => open({ kind: "goal" })}>New goal</Btn></div>
        <div className="goals">{s.goals.map((g) => { const percent = Math.min(100, Math.floor((g.saved / g.target) * 100)); return (
          <section key={g.id} className="goal"><header><h2>{g.name}</h2><IconBtn label={`Edit ${g.name}`} icon="edit" onClick={() => open({ kind: "goal", id: g.id })} /></header>
            <div className="gj"><Jar percent={percent} /><div><p className={cls("big num", isLong(m(g.saved)) && "lg")}>{m(g.saved)}</p><p className="mut">of {m(g.target)}</p><p className="go2"><b>{percent}% there</b><br />{m(Math.max(0, g.target - g.saved))} to go</p></div></div>
            <Btn look="sec" onClick={() => open({ kind: "move", id: g.id })}>Move money</Btn></section>); })}</div></>
        : <Blank art={<Jar percent={0} />} title="No goals yet"><p>Name one thing you’re saving for.</p><Btn look="pri" onClick={() => open({ kind: "goal" })}>New goal</Btn></Blank>}
      {(s.goals.length > 0 || s.kept.total > 0) && <div className="kl"><Sec title="Kept by waiting" art={<Buddy mood="happy" />} figure={m(s.kept.total)}>{s.kept.list.length ? <ul className="mini">{s.kept.list.map((r) => <li key={r.id}><span>{r.name}<small>{keptLine(r, s.user.zone)}</small></span><b className="num">{m(r.amount)}</b></li>)}</ul> : <p className="mut">Nothing yet this month. When you wait and find you don’t need it, it shows here.</p>}</Sec></div>}
    </>
  );
}

const FILTERS = ["All", "Spending", "Money in", "Cash", "Receipts"] as const;
export function Activity() {
  const { gone, open } = useApp(), s = usePurse(), [filter, setFilter] = useState<(typeof FILTERS)[number]>("All"), [query, setQuery] = useState(""), q = query.trim().toLowerCase();
  const shown = s.entries.filter((e) => (!e.deleted || gone.has(e.id)) && (filter === "All" || (filter === "Spending" && e.bucket !== "income") || (filter === "Money in" && e.bucket === "income") || (filter === "Cash" && e.cash) || (filter === "Receipts" && e.receipt)) && `${e.name} ${e.category}`.toLowerCase().includes(q));
  const days = [...Map.groupBy(shown, (e) => e.day)];
  if (!s.entries.some((e) => !e.deleted || gone.has(e.id))) return <Blank art={<Thing name="list" />} title="Nothing written down yet"><p>Everything you say will be listed here.</p><LinkBtn look="pri" to="/talk">Go to Talk</LinkBtn></Blank>;
  return (
    <>
      <div className="top"><h1>Activity</h1>{s.entries.some((e) => !e.deleted) && <Btn look="sec" icon="down" onClick={() => open({ kind: "report" })}>Monthly report</Btn>}</div>
      <div className="tools"><div className="seek"><Icon name="search" /><input type="search" aria-label="Search entries" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /></div><div className="chips" role="group" aria-label="Filter">{FILTERS.map((f) => <button type="button" key={f} aria-pressed={f === filter} onClick={() => setFilter(f)}>{f}</button>)}</div></div>
      {days.length ? <div className="slips">{days.map(([day, list]) => <Sec key={day} title={dayLabel(day, s.today)} figure={dayTotal(list, s.user.currency)} look="torn"><ul className="items">{list.map((e) => <Entry key={e.id} e={e} full />)}</ul></Sec>)}</div>
        : <Blank art={<Thing name="list" />} title="No entries match"><p>Try another word or show everything.</p><Btn look="pri" onClick={() => { setFilter("All"); setQuery(""); }}>Show all</Btn></Blank>}
      {s.more && <p className="mut">These are your newest {s.entries.length} entries. Download my data in Settings has them all.</p>}
    </>
  );
}

export function Settings() {
  const { act, open, tap, note, leave } = useApp(), s = usePurse(), u = s.user, [payday, setPayday] = useState(s.plan.payday), [undo, setUndo] = useState<number | null>(null), held = useRef({ balance: s.plan.balance, currency: u.currency });
  const save = (to: object, said = "Saved.") => tap(async () => { await act("settings", to); note(said); });
  useEffect(() => setPayday(s.plan.payday), [s.plan.payday]);
  // Undo after "Correct my balance" puts the amount back that was here before.
  useEffect(() => { const was = held.current, now = { balance: s.plan.balance, currency: u.currency }; held.current = now; setUndo((old) => balanceUndo(old, was, now)); }, [s.plan.balance, u.currency]);
  const pickPayday = (day: string) => {
    setPayday(day);
    if (day > s.today && daysBetween(s.today, day) <= 366 && day !== s.plan.payday) void save({ payday: day }, "Saved. Your daily amount is updated.");
  };
  const leavePayday = () => { if (payday <= s.today || daysBetween(s.today, payday || s.today) > 366) { note("Choose a payday after today, within a year."); setPayday(s.plan.payday); } };
  const waits = WAITS.map((n): [string, string] => [String(n), n ? waitWords(n) : "Off"]);
  return (
    <>
      <h1>Settings</h1>
      <div className="cols even"><div>
        <Sec title="Money" art={thing("inn")}>
          <div className="balrow"><div><small>In your account</small><b className="big num">{format(s.plan.balance, u.currency)}</b></div><div className="row"><Btn look="sec" onClick={() => open({ kind: "balance" })}>Correct my balance</Btn>{undo !== null && undo >= 0 && <Btn look="txt" onClick={() => tap(async () => { await act("balance", { amount: undo }); setUndo(null); note("Your balance is back as it was."); })}>Undo</Btn>}</div></div>
          <div className="grid2"><Pick label="How long to wait" options={waits} value={String(u.waitMinutes)} onChange={(v) => void save({ waitMinutes: Number(v) })} /><Field label="Next payday" type="date" min={addDays(s.today, 1)} max={addDays(s.today, 366)} value={payday} onChange={(e) => pickPayday(e.target.value)} onBlur={leavePayday} /><Pick label="Currency" options={CURRENCIES} value={u.currency} onChange={(currency) => void save({ currency })} /></div>
          <p className="mut">Changing the wait never shortens one that is already running.{u.demo && " In this demo every wait is 20 seconds."}</p>
        </Sec>
        <Sec title="Your data" art={thing("lock")}><p>Receipts and reports are locked with a key that belongs only to you. Deleting your data destroys that key.</p><div className="row"><a className="btn sec" href="/api/download" download><Icon name="down" /><span>Download my data</span></a><Btn look="dan" onClick={() => open({ kind: "delete" })}>Delete my data</Btn></div></Sec>
      </div><div>
        <Sec title="Voice" art={thing("mic")}><Switch label="Read answers aloud" on={u.voice} onChange={(voice) => void save({ voice })} /><Btn look="sec" onClick={() => open({ kind: "mic" })}>Microphone help</Btn></Sec>
        <Sec title="Account" art={<Buddy />}>{u.demo ? <><p>You are trying PurseTalk with made-up money.</p><div className="row"><SignIn look="pri">Sign in to keep your own</SignIn><Btn look="sec" onClick={() => tap(leave)}>Leave the demo</Btn></div></> : <><p>You are signed in as <b>{u.email}</b>.</p><div className="row"><Btn look="sec" onClick={() => tap(leave)}>Sign out</Btn></div></>}</Sec>
      </div></div>
    </>
  );
}
