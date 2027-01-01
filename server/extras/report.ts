import { createHash } from "node:crypto";
import { monthTitle, shortDay } from "../../shared/days.ts";
import { format } from "../../shared/money.ts";
import { totals } from "../engine/plan.ts";
import type { Entry } from "../engine/types.ts";

type Line = Pick<Entry, "name" | "amount" | "day" | "category" | "bucket">;

/** One month in numbers. Categories and bills together are always exactly the money out. */
export interface Report {
  month: string;
  in: number;
  out: number;
  /** Largest first, without bills. */
  categories: [name: string, amount: number][];
  bills: number;
  kept: { name: string; amount: number }[];
  /** Oldest first. */
  entries: Line[];
}

export const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(v);

/** `entries` holds no deleted ones. */
export function makeReport(month: string, entries: Line[], kept: Report["kept"]): Report {
  const own = entries.filter((e) => e.day.startsWith(`${month}-`)).sort((a, b) => a.day.localeCompare(b.day)), by = new Map<string, number>(), all = totals(own);
  let bills = 0;
  for (const e of own) {
    if (e.bucket === "income") continue;
    if (e.bucket === "bill" || e.category === "Bills") bills += e.amount;
    else by.set(e.category, (by.get(e.category) ?? 0) + e.amount);
  }
  return { month, in: all.in, out: all.out, categories: [...by].sort((a, b) => b[1] - a[1]), bills, kept, entries: own.map(({ name, amount, day, category, bucket }) => ({ name, amount, day, category, bucket })) };
}

/** In the first ten days of a month people want the month that has just finished. `months` is newest first. */
export function monthToShow(months: string[], today: string): string | null {
  const now = today.slice(0, 7), early = Number(today.slice(8)) <= 10;
  return (early ? months.find((m) => m < now) : undefined) ?? months[0] ?? null;
}

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll("&#38;", "&amp;").replaceAll("&#60;", "&lt;").replaceAll("&#62;", "&gt;").replaceAll("&#34;", "&quot;");

// Sizes, gaps and colours are Google Stitch's (report-page-laptop).
const STYLE = `*{box-sizing:border-box;margin:0}body{background:#e9f2de;color:#17271c;font:16px/1.5 "Hanken Grotesk",system-ui,sans-serif;padding:40px 16px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:768px;margin:auto;background:#fff;border-radius:24px;padding:56px;box-shadow:0 12px 32px rgb(23 39 28/.08)}header{display:flex;justify-content:space-between;align-items:center;gap:16px}.logo{display:flex;align-items:center;gap:12px;font-size:20px;font-weight:700}.logo svg{width:42px;height:42px}
button{font-family:inherit;font-size:16px;font-weight:600;flex:none;min-height:44px;padding:0 20px;border:0;border-radius:16px;background:#0b7a45;color:#fff;cursor:pointer}button:focus-visible{outline:3px solid #f0ab00;outline-offset:2px}
h1{font-size:36px;line-height:1.15;letter-spacing:-.01em;margin-top:16px}h2{font-size:20px;margin-bottom:24px}.by{color:#4b5f50;margin-top:8px}section{border-top:1px solid #e3e9dd;margin-top:32px;padding-top:32px}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.three span{color:#4b5f50;display:block}.three b{font-size:24px;overflow-wrap:anywhere}.green{color:#0b7a45}b,td:last-child{font-variant-numeric:tabular-nums}
.bar{display:grid;grid-template-columns:112px minmax(0,1fr) auto;gap:16px;align-items:center;margin-bottom:16px}.bar span{overflow-wrap:anywhere}.bar b{min-width:96px;text-align:right}.bar i{height:14px;border-radius:7px;background:#e6efdd;overflow:hidden}.bar svg{height:14px;border-radius:7px;background:#0b7a45;display:block}
.kept{display:flex;justify-content:space-between;gap:16px;background:#fff0c2;border-radius:16px;padding:10px 16px;margin-bottom:12px;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse}th{font-size:14px;font-weight:600;color:#4b5f50;text-align:left}th,td{padding:14px 12px 14px 0;border-bottom:1px solid #e3e9dd;vertical-align:top}td{overflow-wrap:anywhere}td:nth-child(1),td:nth-child(3){color:#4b5f50}td:nth-child(1){white-space:nowrap}th:last-child,td:last-child{text-align:right;padding-right:0}td:last-child{font-weight:700}tr{break-inside:avoid}
@media(max-width:600px){body{padding:12px}main{padding:24px 20px}header{gap:8px}.logo{gap:8px;font-size:18px}.logo svg{width:36px;height:36px}button{padding:0 14px}h1{font-size:30px}.three{grid-template-columns:1fr;gap:12px}.three div{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.bar{grid-template-columns:minmax(0,1fr) auto;gap:6px 12px}.bar i{grid-column:1/-1;grid-row:2}th:nth-child(3),td:nth-child(3){display:none}}
@page{margin:16mm}@media print{body{background:#fff;padding:0}main{box-shadow:none;border-radius:0;padding:0;max-width:none}button{display:none}}`;
const SCRIPT = `document.querySelector("button").addEventListener("click",()=>print())`;
const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

const PURSE = `<svg viewBox="0 8 200 176" aria-hidden="true"><path d="M52 66C52 30 148 30 148 66" fill="none" stroke="#f0ab00" stroke-width="12" stroke-linecap="round"/><circle cx="90" cy="28" r="11" fill="#f0ab00"/><circle cx="110" cy="28" r="11" fill="#f0ab00"/><path d="M34 70h132c14 30 16 62 8 88-3 12-12 18-24 18H50c-12 0-21-6-24-18-8-26-6-58 8-88z" fill="#0b7a45"/><circle cx="74" cy="112" r="16" fill="#fff"/><circle cx="126" cy="112" r="16" fill="#fff"/><circle cx="77" cy="112" r="8" fill="#17271c"/><circle cx="129" cy="112" r="8" fill="#17271c"/><path d="M89 140q11 9 22 0" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/></svg>`;

export interface Who { name: string; currency: string; today: string }
/** What is locked and kept: the numbers, not the page, so an old report still opens after the page's look has changed. */
export interface Saved { report: Report; who: Who }

/** How a report is shown. `font` is the app's own, put inside because the page may not fetch anything. */
export function reportLook(font: Uint8Array | null = null) {
  const style = (font ? `@font-face{font-family:"Hanken Grotesk";font-weight:100 900;src:url(data:font/woff2;base64,${Buffer.from(font).toString("base64")}) format("woff2")}` : "") + STYLE;
  return {
    /** What the browser lets a report do: its own look, its own print button, nothing else and nobody else. */
    rules: { defaultSrc: ["'none'"], styleSrc: [hash(style)], scriptSrc: [hash(SCRIPT)], fontSrc: ["data:"], sandbox: ["allow-scripts", "allow-modals"] },
    page: (saved: Saved) => reportPage(saved, style),
  };
}

/** The whole report as one page that needs nothing else. Everything a person typed is made harmless. */
function reportPage({ report: r, who }: Saved, style: string): string {
  const m = (n: number) => safe(format(n, who.currency)), title = monthTitle(r.month), kept = r.kept.reduce((n, k) => n + k.amount, 0), bars = [...r.categories, ...(r.bills ? [["Bills", r.bills] as [string, number]] : [])].sort((a, b) => b[1] - a[1]), most = Math.max(1, ...bars.map((b) => b[1]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PurseTalk, ${title}</title><style>${style}</style></head><body><main>
<header><div class="logo">${PURSE}PurseTalk</div><button type="button">Save as PDF</button></header>
<h1>${title}</h1><p class="by">${who.name ? `${safe(who.name)}’s report` : "Your report"}, made ${shortDay(who.today)}, ${who.today.slice(0, 4)}</p>
<section class="three"><div><span>Money in</span><b>${m(r.in)}</b></div><div><span>Money out</span><b>${m(r.out)}</b></div><div><span>Kept by waiting</span><b class="green">${m(kept)}</b></div></section>
${bars.length ? `<section><h2>Where it went</h2>${bars.map(([name, n]) => `<div class="bar"><span>${safe(name)}</span><i aria-hidden="true"><svg width="${Math.max(3, (n / most) * 100).toFixed(1)}%"></svg></i><b>${m(n)}</b></div>`).join("")}</section>` : ""}
${r.kept.length ? `<section><h2>You waited, and kept the money</h2>${r.kept.map((k) => `<div class="kept"><span>${safe(k.name)}</span><b>${m(k.amount)}</b></div>`).join("")}</section>` : ""}
<section><h2>Every entry</h2><table><thead><tr><th>Day</th><th>Name</th><th>Category</th><th>Amount</th></tr></thead><tbody>${r.entries.map((e) => `<tr><td>${shortDay(e.day)}</td><td>${safe(e.name)}</td><td>${safe(e.category)}</td><td${e.bucket === "income" ? ' class="green">+' : ">"}${m(e.amount)}</td></tr>`).join("")}</tbody></table></section>
</main><script>${SCRIPT}</script></body></html>`;
}
