// Taps every visible button, link and menu at common phone sizes, the way a person would.
//   node scripts/phone-taps.mjs http://localhost:4173 [--serve "npm run preview"] [--pages /,/about] [--max 25] [--parallel 2] [--sizes 390x844,844x390] [--storage file.json] [--all] [--no-writes]
//      [--browser chromium,webkit] [--answers scripts/answers.json]   webkit is the engine inside Safari on iPhone
// Fails when: something visible is covered, a tap changes nothing, a link opens the wrong address, two different rows
// open the same thing, a window opens partly off the screen, a page scrolls sideways or can't be reached, a tap causes
// a page error, a page left alone keeps asking for the same thing, text is cut off, off screen, outside its box,
// on top of other text or too faint, things in a row or column are a few pixels out of line, or a page is longer than 5 phone screens
// (looked for at 13 widths, phone to laptop). A long page needs a reason in scripts/pages.mjs: long: { "/terms": "8 screens: a legal text" }.
// --answers: runs on the answers saved by page-data.mjs instead of the real server.
// Can't tell: whether a filter, total or price is right, or whether a design looks good. Those need the project's own tests, and eyes.
// Of buttons that repeat in a list it taps the first, second and last; --all taps every one.
// --storage: {"key":"value"} to put in the browser's storage first, such as a test sign-in.
// Needs `playwright` in the project (npm i -D playwright). Only local addresses, unless --no-writes is on
// (then every request that could change data is stopped).
// To leave one thing out on purpose, put data-phone-skip="why" on it. Skips are listed in the result.
import { readFileSync } from "node:fs";
import { openBrowser, readPages, readSaved, serve, useSaved } from "./answers.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const base = new URL(argv.find((a) => a.startsWith("http")) ?? "http://localhost:4173");
const noWrites = argv.includes("--no-writes");
const local = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$|\.test$/.test(base.hostname);
if (!local && !noWrites) {
  console.error("Refused: this address is not local. Add --no-writes to test it without changing any data.");
  process.exit(2);
}
const MAX = Number(opt("--max", 25));
const SIZES = opt("--sizes", process.env.BROWSERS === "webkit" ? "390x844,844x390" : "320x568,360x740,390x844,430x932,844x390").split(",").filter(Boolean).map((s) => s.split("x").map(Number)); // --sizes "" leaves the taps out
const start = opt("--pages", "/").split(",");
const plan = await readPages(), saved = opt("--answers") ? readSaved(opt("--answers")) : null;

const faults = new Map();
const fault = (size, page, what) => {
  if (engine !== "chromium") size = `${engine} ${size}`;
  const k = `${page}  ${what}`;
  faults.set(k, [...new Set([...(faults.get(k) ?? []), size])]);
};
const MAXROW = argv.includes("--all") ? Infinity : 3;
const WIDTHS = [320, 360, 375, 390, 402, 412, 430, 440, 768, 1024, 1120, 1280, 1440];
const LONGEST = 5.5; // "about five" phone screens of 844 px
const storage = opt("--storage") ? JSON.parse(readFileSync(opt("--storage"), "utf8")) : plan.storage ?? {};
const skipped = new Set(), noisy = new Set(), visited = new Set();
let taps = 0;
const sideways = {}, tried = new Map();

// Runs in the page: everything a finger could tap, with where it is and whether something covers it.
const listTargets = () => {
  const SEL = 'a[href],button,summary,select,input:not([type=hidden]),textarea,[role=button],[role=link],[role=menuitem],[role=tab],[role=switch],[role=checkbox],[role=radio],[role=option],[onclick]';
  const n = {};
  return [...document.querySelectorAll(SEL)].flatMap((el) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    const seen = r.width > 1 && r.height > 1 && s.visibility === "visible" && s.pointerEvents !== "none" && el.checkVisibility({ opacityProperty: true });
    if (!seen || el.disabled || el.getAttribute("aria-disabled") === "true") return [];
    const label = (el.getAttribute("aria-label") || el.innerText || el.placeholder || el.title || el.name || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
    const key0 = `${el.tagName}|${el.getAttribute("role") ?? ""}|${label.replace(/\d+/g, "#")}|${el.getAttribute("href") ?? ""}`;
    // Numbers left out: a countdown or a price in the label must not make it look like another button.
    n[key0] = (n[key0] ?? 0) + 1;
    const key = `${key0}|${n[key0]}`;
    el.__tapKey = key;
    const row = el.closest("li,article,tr,[role=row],[role=listitem]");
    return [{ key, label, inWindow: !!el.closest("[role=dialog],dialog[open]"), row: row ? row.innerText.trim().replace(/\s+/g, " ").slice(0, 200) : "", kind: `${el.tagName}|${typeof el.className === "string" ? el.className : ""}|${row ? "row" : ""}|${el.parentElement?.className ?? ""}`,
      hollow: !!el.closest("form") && el.type === "submit" && [...el.closest("form").elements].some((f) => f.matches("input:not([type=hidden]),textarea") && !f.value), tag: el.tagName, type: el.type ?? "", href: el.tagName === "A" ? el.href : "", skip: el.closest("[data-phone-skip]")?.dataset.phoneSkip,
      download: el.hasAttribute("download"), on: ["aria-current", "aria-selected", "aria-pressed", "aria-checked"].some((a) => !["false", null].includes(el.getAttribute(a))) }];
  });
};
// Runs in the page: scrolls one target into view and says where to tap and what is really at that point.
const aim = (key) => {
  const el = [...document.querySelectorAll("*")].find((e) => e.__tapKey === key);
  if (!el) return { gone: true };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  // A link broken over two lines has an empty middle, so aim at its first line.
  const r = [...el.getClientRects()].find((q) => q.width > 1 && q.height > 1) ?? el.getBoundingClientRect();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return { off: true };
  const top = document.elementFromPoint(x, y);
  const hit = top && (el.contains(top) || top.contains(el) && top.closest("a,button,label") === top || [...(el.labels ?? [])].some((l) => l.contains(top)));
  // A page that is too wide is zoomed out on a phone, so the finger lands somewhere else than the page's own numbers say.
  const v = visualViewport;
  return { x: (x - v.offsetLeft) * v.scale, y: (y - v.offsetTop) * v.scale, hit: !!hit, by: top ? `${top.tagName.toLowerCase()} "${(top.getAttribute("aria-label") || top.innerText || top.className || "").toString().trim().replace(/\s+/g, " ").slice(0, 40)}"` : "nothing" };
};
// Runs in the page: what a person could notice changing.
const look = () => {
  const out = [location.href, document.activeElement?.matches("input,select,textarea") ? "typing" : "", Math.round(scrollY / 50)];
  for (const el of document.querySelectorAll("body *")) {
    if (["SCRIPT", "STYLE"].includes(el.tagName) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const own = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data.trim()).join("");
    const st = getComputedStyle(el), r = el.getBoundingClientRect();
    out.push(`${el.tagName}${own}${el.value ?? ""}${el.checked ?? ""}${st.color}${st.backgroundColor}${st.borderColor}${Math.round(r.width)}x${Math.round(r.height)}${el.getAttribute("aria-expanded") ?? ""}`);
  }
  return out.join("\n");
};
// Runs in the page (or inside an open window): text that is cut off, off screen, outside its box or on top of other text.
const layout = () => {
  const root = [...document.querySelectorAll('[role=dialog],dialog[open]')].at(-1) ?? document.body, bad = [], W = document.documentElement.clientWidth;
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest(".sr-only,[aria-hidden=true]");
  const say = (k, e, x = "") => bad.push(`${k}: "${(e.innerText || e.placeholder || e.value || e.tagName).trim().replace(/\s+/g, " ").slice(0, 45)}"${x}`);
  const pinned = (e) => { for (; e && e !== document.body; e = e.parentElement) if (/fixed|sticky/.test(getComputedStyle(e).position)) return e; return null; };
  if (root !== document.body) { const r = root.getBoundingClientRect(); if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) bad.push(`window "${(root.getAttribute("aria-label") || root.innerText).trim().slice(0, 30)}" is partly off the screen`); }
  const texts = [];
  for (const e of root.querySelectorAll("*")) {
    if (["SCRIPT", "STYLE", "OPTION"].includes(e.tagName) || !seen(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const s = getComputedStyle(e), q = document.createRange(); q.selectNodeContents(e); const t = q.getBoundingClientRect(); if (!t.width) continue;
    if (e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(s.overflowX) && s.display !== "inline") say("text cut off", e);
    if (e.scrollHeight > e.clientHeight + 3 && s.overflowY === "hidden" && s.display !== "inline") say("lines cut off", e);
    let slides = false; for (let p = e; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) slides = true;
    if (slides) continue;
    if (t.right > W + 1 || t.left < -1) say("text off screen", e);
    const b = e.closest("button,a"); if (b && getComputedStyle(b).display !== "inline") { const r = b.getBoundingClientRect(); if (r.width && (t.right > r.right + 1.5 || t.left < r.left - 1.5 || t.bottom > r.bottom + 4 || t.top < r.top - 4)) say("text outside its button", e); }
    texts.push([e, [...q.getClientRects()].filter((r) => r.width > 3 && r.height > 5), pinned(e)]);
  }
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < Math.min(texts.length, i + 40); j++) {
    const [a, x, f] = texts[i], [b, y, g] = texts[j]; if (f !== g || a.contains(b) || b.contains(a)) continue;
    if (x.some((m) => y.some((n) => Math.min(m.right, n.right) - Math.max(m.left, n.left) > 3 && Math.min(m.bottom, n.bottom) - Math.max(m.top, n.top) > 6))) say("text on top of text", a, ` and "${b.innerText.trim().slice(0, 25)}"`);
  }
  // Things that sit side by side or under each other and are only a few pixels out of line: nobody does that on purpose.
  for (const box of root.querySelectorAll("*")) {
    const kids = [...box.children].filter((e) => { const s = getComputedStyle(e); return e.offsetWidth > 20 && seen(e) && s.position === "static" && s.float === "none" && !/^(inline|contents|none)$/.test(s.display) && s.transform === "none"; });
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1], b = kids[i]; if (a.tagName !== b.tagName || String(a.className) !== String(b.className)) continue;
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(), off = (m, n) => Math.abs(m - n) > 1.5, near = (m, n) => Math.abs(m - n) <= 8;
      if (x.right <= y.left + 1 || y.right <= x.left + 1) { if (!off(x.height, y.height) && off(x.top, y.top) && near(x.top, y.top)) say("not level with its neighbour", b, `, ${Math.round(Math.abs(x.top - y.top))} px`); }
      else if (y.top >= x.bottom - 1 && off(x.left, y.left) && off(x.right, y.right) && off((x.left + x.right) / 2, (y.left + y.right) / 2) && near(x.left, y.left)) say("out of line with the one above", b, `, ${Math.round(Math.abs(x.left - y.left))} px`);
    }
  }
  // Text too faint to read. Text over a picture or a gradient can't be worked out here and is left to eyes.
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }), known = {};
  const rgba = (c) => (known[c] ??= (() => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const d = pen.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; })());
  const mix = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const light = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const [e] of texts) {
    if (e.closest(":disabled,[aria-disabled=true]")) continue;
    const layers = []; let unsure = false, faded = 1;
    for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); faded *= Number(s.opacity); if (s.backgroundImage !== "none" || s.mixBlendMode !== "normal") { unsure = true; break; } const c = rgba(s.backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] === 1) break; if (/absolute|fixed/.test(s.position)) { unsure = true; break; } }
    if (unsure) continue;
    const s = getComputedStyle(e), under = layers.reverse().reduce((b, c) => mix(c, b), [255, 255, 255, 1]), ink = rgba(s.color), top = mix([ink[0], ink[1], ink[2], ink[3] * faded], under);
    const [hi, lo] = [light(top.slice(0, 3)), light(under.slice(0, 3))].sort((a, b) => b - a), ratio = (hi + 0.05) / (lo + 0.05), px = parseFloat(s.fontSize);
    const need = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) || !/[\p{L}\p{N}]/u.test(e.innerText) ? 3 : 4.5; // large text and symbols need less
    if (ratio < need - 0.05) say("too faint to read", e, ` (${ratio.toFixed(1)}, needs ${need})`);
  }
  for (const i of document.images) if (i.complete && !i.naturalWidth && i.getBoundingClientRect().width) bad.push(`broken picture: ${i.src.slice(0, 80)}`);
  return [...new Set(bad)];
};
const clean = (u) => { const x = new URL(u); return x.origin + (x.pathname.replace(/\/$/, "") || "/") + x.search + x.hash; };

let stop;
try { stop = await serve(opt("--serve"), base); } catch (e) { console.error(e.message); process.exit(2); }

let browser, pages, jobs, engine;
const unsaved = new Set(), unvisited = new Set(), engines = opt("--browser", process.env.BROWSERS || "chromium").split(",");
const newPage = async (w, h) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, reducedMotion: "reduce", ...(saved && { timezoneId: plan.timezone ?? "UTC", locale: "en-US" }) });

  await ctx.addInitScript((o) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); }, storage);
  const seen = { errors: [], opened: [], stopped: 0 };
  // A button that asks for something this test has no answer for did do something.
  if (saved) await useSaved(ctx, base.origin, saved, { made: plan.made, missing: { add: (n) => { unsaved.add(n); seen.opened.push("asked"); } } });
  await ctx.route("**/*", (route) => {
    const q = route.request(), u = new URL(q.url());
    if (noWrites && !["GET", "HEAD", "OPTIONS"].includes(q.method())) return route.abort();
    if (q.isNavigationRequest() && u.origin !== base.origin) { seen.stopped++; return route.abort(); }
    return route.fallback();
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => seen.errors.push(e.message.split("\n")[0]));
  // "Leave this page?" is answered with yes, or the test could never go on; every other question with no.
  page.on("dialog", (d) => { seen.opened.push("dialog"); (d.type() === "beforeunload" ? d.accept() : d.dismiss()).catch(() => {}); });
  page.on("requestfailed", (q) => { if (new URL(q.url()).origin !== base.origin) seen.opened.push("outside"); }); // the button did ask; this test is what stopped it
  page.on("filechooser", () => seen.opened.push("file"));
  page.on("download", () => seen.opened.push("download"));
  ctx.on("page", (p) => { if (p !== page) { seen.opened.push("tab"); p.close().catch(() => {}); } });
  const waiting = new Set();
  page.on("request", (q) => waiting.add(q)); page.on("requestfinished", (q) => waiting.delete(q)); page.on("requestfailed", (q) => waiting.delete(q));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) waiting.clear(); });
  const settle = async () => { // every answer is in (a page that keeps refreshing never goes fully quiet), then the page stops growing
    await page.waitForTimeout(60);
    for (let i = 0; waiting.size && i < 80; i++) await page.waitForTimeout(50);
    for (let i = 0, n = -1; i < 12; i++) { const m = await page.evaluate(() => document.body.innerText.length).catch(() => -2); if (m === n) break; n = m; await page.waitForTimeout(120); }
  };
  const go = async (p) => { const r = await page.goto(new URL(p, base).href, { waitUntil: "load", timeout: 30000 }); await settle();
    // A page that says it is still loading (aria-busy) is not the page yet: listing its buttons then would skip the real ones.
    const busy = () => page.evaluate(() => !document.body.innerText.trim() || !!document.querySelector("[aria-busy=true]")).catch(() => true);
    if (await busy()) { let n = 0; while (n++ < 100 && await busy()) await page.waitForTimeout(100); if (n > 100) fault(`${w}x${h}`, p, "still loading after 10 seconds"); await settle(); }
    return r?.status() ?? 200; };
  return { ctx, page, seen, settle, go };
};
const addPages = (list) => { for (const t of list) if (t.href && new URL(t.href).origin === base.origin && !t.download) { const u = new URL(t.href), q = u.pathname + u.search; if (pages.includes(q)) continue; if (pages.length < MAX) { pages.push(q); addJobs(q); } else unvisited.add(q); } };
const addJobs = (p) => { jobs.push(() => widths(p)); for (const z of SIZES) jobs.push(() => tapPage(p, z)); };

const widths = async (p) => {
  const { ctx, page, go } = await newPage(WIDTHS[0], 800);
  try {
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 800 });
      const status = await go(p); visited.add(p);
      if (status !== 200 && status !== 304) { fault(w, p, `page did not load (${status})`); continue; }
      const wide = await page.evaluate((w) => document.documentElement.scrollWidth - w, w);
      if (wide > 1) { sideways[p] = Math.max(sideways[p] ?? 0, wide); fault(w, p, "scrolls sideways"); }
      for (const b of await page.evaluate(layout)) fault(w, p, b);
      if (w === 390) {
        const n = await page.evaluate(() => document.documentElement.scrollHeight) / 844, why = plan.long?.[p.split("?")[0]];
        if (n > LONGEST && n > (parseFloat(why) || 0)) fault(w, p, `is ${n.toFixed(1)} phone screens long${why ? `, more than agreed ("${why}")` : ""}: split it, or give the reason in scripts/pages.mjs`);
      }
    }
    // Left alone, a page must not keep asking for the same thing: that drains phones and servers, and nothing on screen shows it.
    const asked = {}; page.on("request", (q) => { asked[q.url()] = (asked[q.url()] ?? 0) + 1; });
    await page.waitForTimeout(4000);
    for (const [u, n] of Object.entries(asked)) if (n > 5) fault("left alone", p, `asks for ${new URL(u).pathname} again and again (${n} times in 4 seconds)`);
  } finally { await ctx.close(); }
};

const tapPage = async (p, [w, h]) => {
  const size = `${w}x${h}`, { ctx, page, seen, settle, go } = await newPage(w, h);
  const ends = new Map();
  try {
    const status = await go(p);
    if (status !== 200 && status !== 304) return;
    const targets = await page.evaluate(listTargets);
    if (!targets.length) return fault(size, p, "nothing to tap: is the page empty?");
    addPages(targets);
    const tapOne = async (t, via) => {
      const name = `${via ? `"${via.label}" then ` : ""}${t.tag.toLowerCase()} "${t.label}"`, where = t.row ? ` (in "${t.row.slice(0, 40)}")` : "";
      let a = await page.evaluate(aim, t.key);
      // A page still loading can swap a button for a new copy of itself: look again before calling it gone.
      for (let i = 0; a.gone && i < 4; i++) { await page.waitForTimeout(300); await page.evaluate(listTargets); a = await page.evaluate(aim, t.key); }
      if (a.gone) return fault(size, p, `${name}: disappeared before it could be tapped`);
      if (a.off) return fault(size, p, `${name}: can't be scrolled onto the screen`);
      if (!a.hit) return fault(size, p, `${name}: covered by ${a.by}`);
      const url0 = page.url(), first = await page.evaluate(look);
      await page.waitForTimeout(120);
      const now = await page.evaluate(look);
      if (first !== now) noisy.add(p);
      seen.errors.length = 0; seen.opened.length = 0; seen.stopped = 0; taps++;
      await page.touchscreen.tap(a.x, a.y);
      await page.waitForTimeout(500); // long enough for a menu that shuts itself again to be caught
      if (t.href && page.url() === url0 && !seen.opened.length && !seen.stopped) await page.waitForURL((u) => u.href !== url0, { timeout: 1500 }).catch(() => {});
      if (page.url() !== url0) await settle();
      for (const e of seen.errors) fault(size, p, `${name}: page error "${e.slice(0, 120)}"`);
      const after = await page.evaluate(look).catch(() => "");
      for (const b of await page.evaluate(() => !!document.querySelector("[role=dialog],dialog[open]")) ? await page.evaluate(layout) : []) fault(size, p, `after ${name}: ${b}`);
      if (t.href) {
        if (!/^https?:/.test(t.href)) return; // mail, phone and app links open outside the page
        if (new URL(t.href).origin !== base.origin) { for (let i = 0; i < 40 && !seen.stopped && !seen.opened.length; i++) await page.waitForTimeout(100); if (!seen.stopped && !seen.opened.length) fault(size, p, `${name}: does not open ${t.href}`); return; }
        const at = clean(page.url()), want = clean(t.href);
        if (at !== want && !seen.opened.length && !t.download) return fault(size, p, `${name}${where}: should open ${want.slice(base.origin.length)} but the address is ${at.slice(base.origin.length)}`);
        // The same link in two different rows must not end on the same thing.
        if (!t.row) return;
        const text = await page.evaluate(() => (document.querySelector("main") ?? document.body).innerText.replace(/\s+/g, " "));
        const twin = (ends.get(t.kind) ?? []).find((x) => x.row !== t.row && x.text === text && text.length > 80);
        if (twin) fault(size, p, `${name}: opens the same thing from "${twin.row.slice(0, 40)}" and "${t.row.slice(0, 40)}"`);
        ends.set(t.kind, [...(ends.get(t.kind) ?? []), { row: t.row, text }]);
        return;
      }
      if (page.url() === url0 && after === now && !t.on && !seen.opened.length && t.tag !== "SELECT" && t.type !== "range") {
        if (t.hollow) skipped.add(`${p}  ${t.label}: does nothing while its box is empty; test it with something typed in`);
        else fault(size, p, `${name}: tapped, and nothing changed`);
      }
    };
    const kinds = {}; for (const t of targets) (kinds[t.kind] ??= []).push(t);
    const chosen = (list) => new Set(list.length <= MAXROW ? list : [list[0], list[1], list.at(-1)]);
    const picks = targets.filter((t) => !t.row || chosen(kinds[t.kind]).has(t));
    for (const t of picks) {
      if (t.skip !== undefined) { skipped.add(`${p}  ${t.label}: ${t.skip || "no reason given"}`); continue; }
      await go(p); await page.evaluate(listTargets);
      await tapOne(t);
      if (t.href || new URL(page.url()).pathname !== new URL(p, base).pathname) continue;
      // Anything new on screen, such as a menu or a window: tap each of those too, once per kind of window.
      // With a window open, only what is inside it counts: the page behind can't be tapped, and shouldn't be.
      const now = await page.evaluate(listTargets), inside = now.some((x) => x.inWindow);
      const fresh = now.filter((x) => (inside ? x.inWindow : !targets.some((y) => y.key === x.key)));
      addPages(fresh);
      const group = {}; for (const f of fresh) (group[f.kind] ??= []).push(f);
      for (const f of fresh.filter((f) => chosen(group[f.kind]).has(f))) {
        if (f.skip !== undefined) { skipped.add(`${p}  ${f.label}: ${f.skip || "no reason given"}`); continue; }
        const once = `${size}>${t.kind}>${f.kind}`, before = tried.get(once) ?? { page: p, n: 0 };
        if (before.page !== p || before.n >= MAXROW) continue; // the same kind of window on another page is the same code
        tried.set(once, { page: p, n: before.n + 1 });
        await go(p); await page.evaluate(listTargets);
        const a = await page.evaluate(aim, t.key);
        if (a.gone || !a.hit) break;
        await page.touchscreen.tap(a.x, a.y); await page.waitForTimeout(500);
        await page.evaluate(listTargets);
        await tapOne(f, t);
      }
    }
  } finally { await ctx.close(); }
};

try {
  for (engine of engines) {
    browser = await openBrowser(engine); pages = [...start]; jobs = []; tried.clear();
    for (const p of start) addJobs(p);
    // Side by side: most of the time is waiting, not work for the computer.
    let busy = 0;
    await Promise.all(Array.from({ length: Number(opt("--parallel", process.env.GITHUB_ACTIONS ? 4 : 2)) }, async () => {
      while (jobs.length || busy) {
        const job = jobs.shift();
        if (!job) { await new Promise((r) => setTimeout(r, 100)); continue; }
        busy++; try { await job(); } catch (e) { fault("run", "", `a check stopped early: ${e.message.split("\n")[0]}`); } finally { busy--; }
      }
    }));
    await browser.close();
  }
} catch (e) { fault("run", "", `${engine} could not run: ${e.message.split("\n")[0]}`); } finally { stop(); }

if (unvisited.size) console.log(`NOTE: ${unvisited.size} more pages were found but not visited (--max ${MAX}): ${[...unvisited].slice(0, 6).join(", ")}`);
console.log(`Tapped ${taps} times on ${visited.size} pages at ${SIZES.length} sizes, layout at ${WIDTHS.length} widths, in ${engines.join(" and ")}: ${[...visited].join(", ")}`);
if (noisy.size) console.log(`NOTE: these pages change by themselves, so a dead button there can be missed: ${[...noisy].join(", ")}`);
if (unsaved.size) console.log(`NOTE: no saved answer for ${[...unsaved].slice(0, 8).join(", ")}: what comes after them was not tested`);
for (const s of skipped) console.log(`SKIPPED ${s}`);
// The same fault on many rows is one fault: show one example and how often it was seen.
const groups = new Map();
for (const [k, sizes] of faults) {
  const page = k.split("  ")[0], what = k.slice(page.length + 2);
  const same = `${page.split("?")[0].replace(/\/[^/]*\d[^/]*/g, "/#")} ${what.replace(/^after .*?: (?=window|text|lines)/, "").replace(/"[^"]*"/g, "*").replace(/(\/[\w-]+)[^\s]*/g, "$1").replace(/covered by .*/, "covered")}`;
  const g = groups.get(same) ?? { page, what, n: 0, sizes: new Set() };
  g.n++; sizes.forEach((z) => g.sizes.add(z)); groups.set(same, g);
}
for (const g of groups.values()) console.log(`FAULT ${g.page}  ${g.what}${g.what === "scrolls sideways" ? `, by up to ${sideways[g.page]} px` : ""}${g.n > 1 ? `  (and ${g.n - 1} more like it)` : ""}  [${[...g.sizes].join(", ")}]`);
console.log(groups.size ? `${groups.size} kinds of fault, ${faults.size} in all` : "No faults found");
process.exit(groups.size ? 1 : 0);
