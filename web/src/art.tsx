import { useId } from "react";
import { daysBetween, shortDay } from "../../shared/days.ts";

/** Every drawing in the app. The shapes come from the approved design. They are fixed text from this file, never a person's words. */

const ICONS = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  clip: '<path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6"/>',
  talk: '<path d="M4 5h16v11H11l-5 4v-4H4z"/>',
  plan: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  save: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  gear: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
  lock: '<rect x="5" y="11" width="14" height="9.500" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  cart: '<path d="M3 4h2.5l2 11h10l2-8H6.5"/><circle cx="9" cy="19" r="1.4"/><circle cx="16.500" cy="19" r="1.4"/>',
  food: '<path d="M6 3v7a2 2 0 0 0 4 0V3M8 12v9M17 3c-2 1-3 4-3 7h3v11"/>',
  bus: '<rect x="5" y="4" width="14" height="13" rx="2"/><path d="M5 11h14M8 17v3M16 17v3"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  gift: '<rect x="4" y="10" width="16" height="10" rx="1"/><path d="M12 10v10M3 10h18M12 10c-6 0-5-6-2-6 2 0 2 6 2 6s0-6 2-6c3 0 4 6-2 6"/>',
  inn: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  dn: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  edit: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  undo: '<path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  warn: '<path d="M12 4l9 16H3zM12 10v4M12 17h.01"/>',
  down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400"/>',
};
export type IconName = keyof typeof ICONS;
export const Icon = ({ name }: { name: IconName }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />;

const coin = (x: number, y: number) => `<ellipse cx="${x}" cy="${y + 4}" rx="13" ry="5" fill="#d08f00"/><ellipse cx="${x}" cy="${y}" rx="13" ry="5" fill="#f0ab00"/><ellipse cx="${x}" cy="${y}" rx="8" ry="2.800" fill="#ffcf52"/>`;
const THINGS = {
  inn: coin(17, 37) + coin(17, 30) + coin(17, 23) + coin(33, 38) + coin(33, 31),
  mic: '<path d="M11 22a13 13 0 0 0 26 0M24 35v7M16 43h16" fill="none" stroke="#f0ab00" stroke-width="4" stroke-linecap="round"/><rect x="16" y="4" width="16" height="26" rx="8" fill="#0a7a43"/><path d="M20 12h8M20 18h8" stroke="#a5d65a" stroke-width="2.500" stroke-linecap="round"/>',
  lock: '<path d="M14 22v-6a8 8 0 0 1 16 0v6" fill="none" stroke="#7f9a86" stroke-width="5"/><rect x="7" y="20" width="30" height="23" rx="6" fill="#0a7a43"/><circle cx="22" cy="30" r="3.500" fill="#fff"/><path d="M22 31v5" stroke="#fff" stroke-width="3" stroke-linecap="round"/><g fill="none" stroke="#f0ab00" stroke-width="3.500"><circle cx="39" cy="31" r="4.500"/><path d="M39 36v9M39 41h4"/></g>',
  cart: '<path d="M14 20l7-13M34 20l-7-13" stroke="#8a4a22" stroke-width="3.500" stroke-linecap="round"/><path d="M8 21h32l-4 20a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3z" fill="#cf5a24"/><rect x="4" y="17" width="40" height="8" rx="4" fill="#f0ab00"/><path d="M18 30v8M24 30v8M30 30v8" stroke="#fff" stroke-width="2.500" stroke-linecap="round"/>',
  list: '<path d="M10 4h28v38l-4.700-3-4.600 3-4.700-3-4.700 3-4.600-3-4.700 3z" fill="#fff" stroke="#bdd3a8" stroke-width="2"/><path d="M16 13h16" stroke="#0a7a43" stroke-width="3.500" stroke-linecap="round"/><path d="M16 21h16M16 28h9" stroke="#bdd3a8" stroke-width="3" stroke-linecap="round"/><path d="M29 28h3" stroke="#f0ab00" stroke-width="3.500" stroke-linecap="round"/>',
  plan: '<rect x="11" y="4" width="26" height="20" rx="2" fill="#dff0c6" stroke="#8cbd5a" stroke-width="1.500"/><circle cx="24" cy="12" r="4" fill="#8cbd5a"/><path d="M4 18h40v20a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill="#075f34"/><path d="M4 17l20 14 20-14v21a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill="#0a7a43"/>',
  bill: '<rect x="6" y="8" width="36" height="35" rx="6" fill="#fff" stroke="#b9cbe0" stroke-width="2"/><path d="M6 19v-5a6 6 0 0 1 6-6h24a6 6 0 0 1 6 6v5z" fill="#2f6fb5"/><path d="M16 4v8M32 4v8" stroke="#1f5490" stroke-width="3.500" stroke-linecap="round"/><path d="M13 27h6M21 27h6M29 27h6M13 35h6M21 35h6" stroke="#2f6fb5" stroke-width="4"/>',
  tv: '<path d="M17 43h14M24 36v7" stroke="#1f5490" stroke-width="4" stroke-linecap="round"/><rect x="3" y="8" width="42" height="29" rx="5" fill="#2f6fb5"/><rect x="8" y="13" width="32" height="19" rx="2" fill="#dbe8f6"/><path d="M21 17.500l8 5-8 5z" fill="#2f6fb5"/>',
  clock: '<circle cx="24" cy="25" r="19" fill="#f0ab00"/><circle cx="24" cy="25" r="13.500" fill="#fff"/><path d="M24 17v8l5 4" fill="none" stroke="#6b4700" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
  key: '<g fill="none" stroke="#b3261e" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="24" r="7"/><path d="M19 24h4l-2 3"/><path d="M29 22l15 5M38 25l-2 6M43 27l-2 5"/></g>',
};
export type ThingName = keyof typeof THINGS;
/** Things found in a purse. */
export const Thing = ({ name }: { name: ThingName }) => <svg className="obj" viewBox="0 0 48 48" aria-hidden="true" dangerouslySetInnerHTML={{ __html: THINGS[name] }} />;

export type Mood = "awake" | "sleep" | "happy" | "worried";
const Eye = ({ x, mood }: { x: number; mood: Mood }) =>
  mood === "sleep" ? <path className="bl" d={`M${x - 13} 112q13 12 26 0`} />
  : mood === "happy" ? <path className="bl" d={`M${x - 13} 116q13 -18 26 0`} />
  : <g className="eye"><circle cx={x} cy="112" r="16" fill="#fff" /><circle className="bp" cx={x + (mood === "worried" ? 0 : 3)} cy={mood === "worried" ? 117 : 112} r="8" /></g>;
const MOUTH: Record<Mood, string> = { awake: "M89 140q11 9 22 0", sleep: "M89 140q11 9 22 0", happy: "M84 136q16 20 32 0", worried: "M88 148q12 -10 24 0" };

/** The purse itself: the character that talks. */
export const Buddy = ({ mood = "awake" }: { mood?: Mood }) => (
  <svg className={`buddy ${mood}`} viewBox="0 8 200 176" aria-hidden="true">
    {mood === "happy" && <g className="coins"><circle cx="56" cy="30" r="13" /><circle cx="146" cy="24" r="13" /></g>}
    <path className="bb" d="M30 76C12 108 8 168 44 178H156C192 168 188 108 170 76Z" /><path className="bs" d="M38 92C26 122 26 160 50 166H150C174 160 174 122 162 92" /><path className="bf" d="M28 80C42 54 158 54 172 80" />
    <circle className="bk" cx="89" cy="50" r="11" /><circle className="bk" cx="111" cy="50" r="11" />
    <Eye x={74} mood={mood} /><Eye x={126} mood={mood} /><path className="bl" d={MOUTH[mood]} />
    {mood === "sleep" && <path className="zz" d="M158 22h18l-18 20h18" />}
  </svg>
);

/** A savings jar, filled to its exact percentage. */
export function Jar({ percent }: { percent: number }) {
  const h = Math.max(0, Math.min(100, percent)) * 0.9, y = 114 - h, id = useId();
  return (
    <svg className="jar" viewBox="8 0 80 122" aria-hidden="true">
      <clipPath id={id}><rect x="17" y="24" width="62" height="90" rx="13" /></clipPath>
      <rect x="14" y="21" width="68" height="96" rx="16" fill="#f1f7ea" stroke="#bdd3a8" strokeWidth="3" />
      {percent > 0 && (
        <g clipPath={`url(#${id})`}>
          <rect x="16" y={y} width="64" height={h + 2} fill="#f0ab00" /><path d={[11, 22, 33, 44, 55, 66].map((n) => `M16 ${y + n}h64`).join("")} stroke="#d08f00" strokeWidth="2" />
          <g fill="#ffcf52" stroke="#d08f00" strokeWidth="1.5"><ellipse cx="31" cy={y} rx="13" ry="4" /><ellipse cx="65" cy={y + 1} rx="13" ry="4" /><ellipse cx="48" cy={y + 3} rx="13" ry="4" /></g>
        </g>
      )}
      <rect x="23" y="32" width="6" height="66" rx="3" fill="#fff" opacity=".75" /><rect x="20" y="13" width="56" height="8" rx="3" fill="#0a7a43" /><rect x="24" y="3" width="48" height="11" rx="4" fill="#0a7a43" />
    </svg>
  );
}

/** A leaf of a tear-off calendar. */
export function Leaf({ day, look = "" }: { day: string; look?: string }) {
  const [month, date] = shortDay(day).split(" ");
  return <span className={`cal ${look}`} aria-hidden="true"><i>{month}</i><b>{date}</b></span>;
}

/** The wait clock. `left` goes from 1 to 0. */
export const Ring = ({ size, left, time }: { size: number; left: number; time: string }) => (
  <div className="ring" style={{ "--s": `${size}px` }}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44" pathLength="100" /><circle className="go" cx="50" cy="50" r="44" pathLength="100" style={{ strokeDashoffset: 100 - left * 100 }} /></svg>
    <div><b className="num">{time}</b><small>left</small></div>
  </div>
);

/** Every unpaid bill on its true day, from today to payday. */
export function Road({ today, payday, bills }: { today: string; payday: string; bills: { nextDue: string; late: string[]; worried: boolean }[] }) {
  if (!bills.length) return null;
  const days = Math.max(1, daysBetween(today, payday)), stops = new Map<number, typeof bills>();
  for (const b of bills) { const d = Math.max(0, daysBetween(today, b.nextDue)); stops.set(d, [...(stops.get(d) ?? []), b]); }
  const at = [...stops].sort((a, b) => a[0] - b[0]), low = new Set<number>();
  // Two leaves close together don't cover each other: the second one hangs lower.
  at.forEach(([d], n) => { const before = at[n - 1]?.[0]; if (before !== undefined && (d - before) / days < 0.055 && !low.has(before)) low.add(d); });
  return (
    <section className="road" role="img" aria-label={`${bills.length} ${bills.length === 1 ? "bill" : "bills"} before payday on ${shortDay(payday)}`}>
      <div className="ends"><span><b>Today</b> {shortDay(today)}</span><span><b>Payday</b> {shortDay(payday)}</span></div>
      <div className="way">
        {at.map(([d, list]) => (
          <span key={d} className={`stop ${low.has(d) ? "low" : ""}`} style={{ left: `${(d / days) * 100}%` }}>
            <Leaf day={list[0]!.nextDue} look={list.some((b) => b.late.length || b.worried) ? "am" : ""} />{list.length > 1 && <em>{list.length}</em>}
          </span>
        ))}
      </div>
    </section>
  );
}
