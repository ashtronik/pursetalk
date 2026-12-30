import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { parse } from "../../shared/money.ts";
import { api, outbox, Problem, sayOf, type MessageRow, type State } from "./api.ts";
import { Buddy, Icon } from "./art.tsx";
import { Btn, clockText, Entry, Field, IconBtn, Kept, MoneyField, NextBills, PayCard, Today, WaitCard } from "./parts.tsx";
import { useApp, usePurse } from "./purse.tsx";
import { LONGEST_RECORDING, record, speaker, type Recording } from "./sound.ts";

const SAMPLES = ["I want 80 for new headphones", "Coffee was 3 and the bus was 2, cash"];

function Bubble({ m, last }: { m: MessageRow; last: boolean }) {
  const { s, act, tap, note } = useApp(), mine = m.who === "me", entries = (m.data.entries ?? []).flatMap((id) => s!.entries.find((e) => e.id === id) ?? []);
  const hear = () => { speaker.unlock(); void speaker.say(m.id, m.data.lines.length).then((ok) => { if (!ok) note("The voice isn’t answering right now. The words are here on the screen."); }); };
  const answer = (yes: boolean) => tap(() => act("confirm", { id: m.id, yes }));
  return (
    <div className={`msg ${mine ? "me" : "pt"}`}>{!mine && <Buddy />}
      <div><div className="bub"><p><span className="sr-only">{mine ? "You said: " : "PurseTalk: "}</span>{m.text}</p>{!mine && <button type="button" className="hear" aria-label="Hear this again" onClick={hear}><Icon name="play" /></button>}</div>
        {last && m.data.confirm && <div className="row yesno"><Btn look="pri" onClick={() => answer(true)}>Yes, write it down</Btn><Btn look="sec" onClick={() => answer(false)}>No</Btn></div>}
        {entries.length > 0 && <ul className="items slip">{entries.map((e) => <Entry key={e.id} e={e} />)}</ul>}
      </div>
    </div>
  );
}

/** The typed form, for when nobody can listen. It needs no AI. */
function Form({ why }: { why: string }) {
  const { act, tap, note, offline } = useApp(), { currency } = usePurse().user, [name, setName] = useState(""), [amount, setAmount] = useState("");
  const working = useRef(false);
  const save = async () => {
    if (working.current) return;
    working.current = true;
    await tap(write);
    working.current = false;
  };
  const write = async () => {
    const minor = parse(amount, currency), what = name.trim();
    if (!what || minor === null) return note("Add what it was for and an amount.");
    const body = { name: what, amount: minor };
    try {
      await act("write", body);
      note("Written down.");
    } catch (e) {
      if (!(e instanceof Problem && e.code === "offline" && offline && outbox.add("/api/do", { what: "write", ...body }))) throw e;
      note("Kept on this device. I’ll write it down when you’re back online.");
    }
    setName("");
    setAmount("");
  };
  return (
    <form noValidate className="comp formy" onSubmit={(e) => { e.preventDefault(); void save(); }}><p><b>{why}</b></p><Field label="What for" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      <MoneyField label="Amount" currency={currency} value={amount} onChange={(e) => setAmount(e.target.value)} /><Btn look="pri" submit>Write it down</Btn></form>
  );
}

export function Talk() {
  const { act, take, tap, note, open, pop, talk, setBusy, setCheer, reload } = useApp(), s = usePurse(), [text, setText] = useState(""), [saying, setSaying] = useState<string | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null), [seconds, setSeconds] = useState(0), thread = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null), starting = useRef(false);
  const hours = `morning-${s.today}`, greeted = useRef(""), asking = s.asking?.id ?? null, seen = useRef<number | null>(null), newest = s.messages.at(-1)?.id, waitId = s.waiting?.id ?? null, clock = useRef<number | null>(null);

  // The first visit of the day starts with the summary. Its key is the day, so two tabs or a reload write it once.
  useEffect(() => {
    if (greeted.current === hours) return;
    greeted.current = hours;
    api.once(hours, "summary").then(take, () => undefined);
  }, [hours, take]);

  // A want that isn't decided yet opens its pop-up, also after a reload.
  useEffect(() => {
    if (asking !== null && seen.current !== asking && !pop) { seen.current = asking; open({ kind: "ask" }); }
  }, [asking, open, pop]);

  // The newest words are always in view: the conversation scrolls by itself on a laptop, the page does on a phone.
  useLayoutEffect(() => {
    const t = thread.current, page = t?.closest(".main");
    if (!t || !page) return;
    t.scrollTop = t.scrollHeight;
    if (getComputedStyle(page).overflowY === "hidden") return void (clock.current = waitId);
    // A wait that just started, or is found on arriving, stands at the top of a phone.
    page.scrollTop = waitId !== null && waitId !== clock.current ? 0 : page.scrollHeight;
    clock.current = waitId;
  }, [newest, saying, waitId]);

  const answered = (next: State) => {
    take(next);
    const m = next.messages.at(-1);
    if (m?.who === "app" && next.user.voice) void speaker.say(m.id, m.data.lines.length);
  };
  /** Sends words or a recording, and turns every kind of "no" into the right next step. */
  async function send(said: string, work: () => Promise<State>, retype = "") {
    if (saying !== null) return;
    speaker.stop();
    setCheer(false);
    setSaying(said);
    try {
      answered(await work());
    } catch (e) {
      const code = e instanceof Problem ? e.code : "";
      if (code === "offline" && retype && !navigator.onLine && outbox.add("/api/note", { text: retype })) note("Kept on this device. I’ll write it down when you’re back online.");
      else {
        if (retype) setText(retype); // nobody has to type it twice
        // The first two have a screen of their own that says it.
        if (code === "limit") { open({ kind: "limit" }); void reload(); }
        else if (code === "ai-busy") setBusy();
        else {
          if (code === "signed-out") void reload();
          note(sayOf(e));
        }
      }
    } finally {
      setSaying(null);
    }
  }
  const type = (words: string) => { speaker.unlock(); return send(words, () => api.note(words), words); };
  const submit = (e: FormEvent) => { e.preventDefault(); const words = text.trim(); if (!words) return box.current?.focus(); setText(""); void type(words); };

  async function begin() {
    if (starting.current || recording) return;
    speaker.unlock();
    speaker.stop();
    if (!("mediaDevices" in navigator) || typeof MediaRecorder === "undefined") return note("This browser can’t record. Please type instead.");
    starting.current = true;
    try {
      setSeconds(0);
      setRecording(await record());
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") open({ kind: "mic" });
      else note(name === "NotFoundError" ? "I can’t find a microphone. Please type instead." : "The microphone didn’t start. Please try again, or type instead.");
    } finally {
      starting.current = false;
    }
  }
  const finish = useRef<() => void>(() => undefined);
  useEffect(() => { finish.current = () => { if (!recording) return; setRecording(null); void send("…", async () => api.voice(await recording.stop())); }; });
  useEffect(() => {
    if (!recording) return;
    const from = Date.now(), timer = setInterval(() => { const n = Math.floor((Date.now() - from) / 1000); setSeconds(n); if (n >= LONGEST_RECORDING) { clearInterval(timer); finish.current(); } }, 250);
    return () => clearInterval(timer);
  }, [recording]);
  // Leaving the page switches the microphone and the voice off.
  const live = useRef<Recording | null>(null);
  useEffect(() => { live.current = recording; }, [recording]);
  useEffect(() => () => { live.current?.cancel(); speaker.stop(); }, []);

  const summary = () => { speaker.unlock(); return tap(async () => { answered(await act("summary")); }); };
  const recent = s.messages.slice(-30);
  return (
    <div className="ta">
      <div className="conv"><h1 className="th sr-only">Talk</h1><div className="phoneToday"><Today /></div>
        <div className="thread" aria-live="polite" ref={thread} tabIndex={0} role="log" aria-label="Conversation">
          {recent.map((m, n) => <Bubble key={m.id} m={m} last={n === recent.length - 1} />)}
          {saying !== null && <><div className="msg me"><div><div className="bub"><p>{saying}</p></div></div></div><div className="msg pt"><Buddy /><div><div className="bub"><p className="mut think">Thinking…</p></div></div></div></>}
        </div>
        <div className="conf">
          {talk === "ready" && !recording && <div className="tries"><button type="button" className="help" onClick={() => open({ kind: "afford" })}><Icon name="save" />Can I afford this?</button><button type="button" className="help" onClick={() => void summary()}><Icon name="play" />Morning summary</button><small>Try saying</small>{SAMPLES.map((words) => <button type="button" key={words} onClick={() => void type(words)}>{words}</button>)}</div>}
          {talk !== "ready" ? <Form why={talk === "busy" ? "The AI is busy. Use the form for now." : "That’s all the talking for today. The form still works."} />
            : recording ? <div className="comp rec"><span className="wave" aria-hidden="true">{Array.from({ length: 18 }, (_, n) => <i key={n} />)}</span><b className="num" role="timer" aria-label="Recording">{clockText(seconds * 1000)}</b><Btn look="txt" onClick={() => { recording.cancel(); setRecording(null); }}>Cancel</Btn><button type="button" className="mic on" aria-label="Stop and send" onClick={() => finish.current()}><Icon name="stop" /></button></div>
            : <form noValidate className="comp" onSubmit={submit}><IconBtn label="Add a transfer receipt" icon="clip" onClick={() => open({ kind: "receipt" })} /><input ref={box} id="say" aria-label="Type what you spent or want" placeholder="Say or type it" maxLength={300} autoComplete="off" enterKeyHint="send" value={text} onChange={(e) => setText(e.target.value)} /><button className="icb go" aria-label="Send"><Icon name="send" /></button><button type="button" className="mic" aria-label="Record" onClick={() => void begin()}><Icon name="mic" /></button></form>}
        </div>
      </div>
      <aside className="rail" aria-label="Your day"><PayCard /><WaitCard /><Today /><NextBills /><Kept /></aside>
    </div>
  );
}
