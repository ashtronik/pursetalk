// Compares what each page shows with the data behind it, on saved answers.
//   node scripts/page-data.mjs http://localhost:4173 [--serve "npm run preview"] [--browser chromium,webkit] [--only /sports]
//   node scripts/page-data.mjs --save https://the-site     saves the answers of the pages in scripts/pages.mjs (reads only)
// What a page should show is written in scripts/pages.mjs, from the plan and never copied from the page's own code. Fails when:
//   a list leaves something out without saying how many there are, or shows something the filter excludes (every combination of filters);
//   a group that exists in the data has no place on the page; an item opens another item;
//   a page says the same when its data could not be read as when there is none; a save is sent twice.
// pages.mjs: export default {
//   answers: "scripts/answers.json", storage: {}, timezone: "UTC",
//   pages: ["/", "/sports"],                            every page that shows data
//   made: (name, get) => answer or undefined            answers that can be built from saved ones, such as one item
//   sameWhenFailed: { "/ /api/news": "why it may stay silent" },
//   lists: [{ at: "/sports", items: (get) => [...],     everything this page is about, from the saved answers
//     link: 'a[href^="/match/"]', id: (item) => "/match/1",   the link of one item
//     filters: [{ in: "Match status", options: { Live: (item, now) => true } }],   buttons by the name on them; options may be (items, now) => ({...})
//     group: (item) => "NBA", more: /^Show \d+ more/, apart: "section.others",    apart: shown under its own heading, outside the filter
//     says: (item) => ["Raptors"] }],                   words the opened page must have
//   saves: [{ at: "/company", fill: { "Company name": "Ada Ltd" }, press: "Create company", sends: "/api/company", answer: { id: 1 } }],
// }
import { writeFileSync } from "node:fs";
process.env.TZ ??= "UTC";
const { emptied, nameOf, openBrowser, readPages, readSaved, reader, serve, useSaved } = await import("./answers.mjs");

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const plan = await readPages(opt("--pages-file")), file = opt("--answers", plan.answers ?? "scripts/answers.json");
const only = opt("--only"), pages = (plan.pages ?? []).filter((p) => !only || p === only), lists = (plan.lists ?? []).filter((l) => !only || l.at === only), saves = (plan.saves ?? []).filter((s) => !only || s.at === only);

if (argv.includes("--save")) {
  const site = new URL(opt("--save")), browser = await openBrowser(), page = await browser.newPage(), saved = { from: site.origin, at: Date.now(), answers: {} };
  await page.route("**/*", (r) => (["GET", "HEAD", "OPTIONS"].includes(r.request().method()) ? r.continue() : r.abort()));
  page.on("response", async (r) => {
    const q = r.request();
    if (new URL(r.url()).origin !== site.origin || !["fetch", "xhr"].includes(q.resourceType()) || q.method() !== "GET" || saved.answers[nameOf(r.url())]) return;
    const h = r.headers(), body = await r.text().catch(() => null);
    if (body && r.ok()) saved.answers[nameOf(r.url())] = { status: r.status(), headers: Object.fromEntries(["content-type", "date", "age"].filter((k) => h[k]).map((k) => [k, h[k]])), body };
  });
  for (const p of plan.pages ?? ["/"]) { await page.goto(new URL(p, site).href, { waitUntil: "load" }); await page.waitForTimeout(4000); }
  await browser.close();
  writeFileSync(file, JSON.stringify(saved));
  console.log(`Saved ${Object.keys(saved.answers).length} answers in ${file}: ${Object.keys(saved.answers).join(", ")}`);
  process.exit(0);
}

const base = new URL(argv.find((a) => a.startsWith("http")) ?? "http://localhost:4173");
const saved = readSaved(file), get = reader(saved), now = saved.at;
if (!pages.length && !lists.length && !saves.length) { console.error("scripts/pages.mjs names no pages, lists or saves, so nothing would be checked."); process.exit(2); }

const faults = new Map(), notes = new Set();
let views = 0, opened = 0;
const fault = (at, what) => faults.set(`${at}  ${what}`, (faults.get(`${at}  ${what}`) ?? 0) + 1);
const some = (list) => `${list.slice(0, 3).join(", ")}${list.length > 3 ? ` and ${list.length - 3} more` : ""}`;

let browser;
const open = async (at, { change, made, size = [390, 844], before } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: "reduce", timezoneId: plan.timezone ?? "UTC", locale: "en-US" });
  await ctx.addInitScript((o) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); }, plan.storage ?? {});
  const asked = new Set(), missing = await useSaved(ctx, base.origin, saved, { change, made: async (n, g, q) => (await made?.(n, g, q)) ?? plan.made?.(n, g, q) });
  await before?.(ctx);
  const page = await ctx.newPage();
  page.on("dialog", (d) => (d.type() === "beforeunload" ? d.accept() : d.dismiss()).catch(() => {}));
  page.on("request", (q) => { if (["fetch", "xhr"].includes(q.resourceType()) && new URL(q.url()).origin === base.origin && q.method() === "GET") asked.add(nameOf(q.url())); });
  await page.goto(new URL(at, base).href, { waitUntil: "load" });
  await still(page);
  return { ctx, page, asked, missing };
};
/** Waits until the words on the page stop changing. */
const still = async (page) => { for (let i = 0, was = null, same = 0; i < 40 && same < 3; i++) { await page.waitForTimeout(120); const t = await words(page).catch(() => null); same = t === was ? same + 1 : 0; was = t; } };
const words = (page) => page.evaluate(() => (document.querySelector("main") ?? document.body).innerText.replace(/\s+/g, " ").trim());

// ---------- a failed answer must not look like an empty one ----------
async function failed(at) {
  const normal = await open(at), usual = await words(normal.page), asks = [...normal.asked];
  await normal.ctx.close();
  for (const name of asks) {
    if (!saved.answers[name] && !plan.made?.(name, get)) { notes.add(`${at} asks for ${name}, which is not saved: what happens when it fails was not tested`); continue; }
    const see = async (change, not) => {
      const v = await open(at, { change: (n, b) => (n === name ? change(b) : null) });
      let t = await words(v.page);
      // Some pages try again for a while before they give up, so a different first look is not the final one.
      if (not !== undefined && t !== not) { await v.page.waitForTimeout(8000); t = await words(v.page); }
      await v.ctx.close(); views++; return t;
    };
    const none = await see((b) => ({ body: JSON.stringify(emptied(JSON.parse(b))) }));
    const down = await see(() => ({ status: 500, body: '{"error":"down"}' }), none);
    const why = plan.sameWhenFailed?.[`${at} ${name}`];
    if (down === none && down !== usual && why) notes.add(`${at}: a failed ${name} looks like an empty one, on purpose: ${why}`);
    else if (down === none && down !== usual) fault(at, `says the same when ${name} fails as when it has nothing: "${difference(usual, down)}"`);
  }
}
const difference = (a, b) => { let i = 0; while (i < b.length && a[i] === b[i]) i++; return b.slice(Math.max(0, i - 20), i + 90).trim(); };

// ---------- lists against the data ----------
/** Links on screen, outside the parts that have their own heading, and the whole numbers written near them. */
const onPage = (page, l) => page.evaluate(({ link, apart }) => {
  const root = document.querySelector("main") ?? document.body, seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
  const ids = [...root.querySelectorAll(link)].filter((e) => seen(e) && !(apart && e.closest(apart))).map((e) => { const u = new URL(e.href); return decodeURIComponent(u.pathname + u.search); });
  return { ids: [...new Set(ids)], text: root.innerText.replace(/\s+/g, " ") };
}, { link: l.link, apart: l.apart });

/** A button by the name a person reads: all of its text, or one whole line of it ("Tue" over "Dec 29"), with or without a count. */
const button = (page, group, name) => {
  const exact = name instanceof RegExp ? name : new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s*\\d+)?\\s*$`);
  const box = group ? ["tablist", "radiogroup", "group", "navigation", "toolbar"].map((r) => page.getByRole(r, { name: group, exact: true })).reduce((x, y) => x.or(y)) : page.locator("main");
  const all = box.locator("button,a,[role=tab],[role=radio]").filter({ visible: true });
  return all.filter({ hasText: exact }).or(all.filter({ has: page.locator("*").filter({ hasText: exact }) }));
};

async function compare(l) {
  const all = l.items(get, now), id = (x) => l.id(x), byId = new Map(all.map((x) => [id(x), x]));
  // Every combination of filters. The options of one may depend on what the ones before it leave.
  const combos = [], walk = (i, left, path) => {
    if (i === (l.filters ?? []).length) return combos.push({ path, want: left });
    const f = l.filters[i], options = typeof f.options === "function" ? f.options(left, now) : f.options;
    for (const [name, fits] of Object.entries(options)) walk(i + 1, left.filter((x) => fits(x, now)), [...path, { in: f.in, name }]);
  };
  walk(0, all, []);
  if (!combos.some((c) => c.want.length)) return fault(l.at, "the saved answers hold nothing for this list, so it was not tested");
  const v = await open(l.at, { size: l.size });
  for (const { path, want } of combos) {
    const at = `${l.at}${path.length ? ` [${path.map((p) => p.name).filter(Boolean).join(" + ")}]` : ""}`;
    await v.page.goto(new URL(l.at, base).href, { waitUntil: "load" }); await still(v.page);
    let stuck = false;
    for (const p of path) {
      if (!p.name) continue; // this filter has nothing to press here
      const b = button(v.page, p.in, p.name);
      if (!(await b.count())) { stuck = true; if (want.length) fault(at, `there is no "${p.name}" to press, though the data has ${want.length}`); break; }
      await b.first().click(); await still(v.page);
    }
    if (stuck) continue;
    for (let i = 0; l.more && i < 60; i++) { const m = button(v.page, null, l.more); if (!(await m.count())) break; await m.first().click(); await v.page.waitForTimeout(80); }
    views++;
    const { ids, text } = await onPage(v.page, l), wanted = new Set(want.map(id)), label = (x) => l.says?.(byId.get(x) ?? {})?.join(" v ") ?? x;
    const extra = ids.filter((x) => !wanted.has(x)), left = want.filter((x) => !ids.includes(id(x)));
    if (extra.length) fault(at, `shows ${extra.length} that don't belong: ${some(extra.map((x) => (byId.has(x) ? label(x) : x)))}`);
    const groups = Map.groupBy(want, (x) => l.group?.(x) ?? "");
    for (const [g, list] of groups) {
      if (g && !text.toLowerCase().includes(g.toLowerCase())) { fault(at, `"${g}" is nowhere on the page, though the data has ${list.length}`); continue; }
      const gone = list.filter((x) => left.includes(x));
      // Showing only the first few is fine when the page gives the full number, as in "See all 23".
      if (gone.length && (gone.length === list.length || !new RegExp(`\\b${list.length}\\b`).test(text.replaceAll(",", "")))) fault(at, `leaves out ${gone.length} of ${list.length}${g ? ` in ${g}` : ""}, and doesn't say so: ${some(gone.map((x) => label(id(x))))}`);
    }
  }
  // The first, a middle and the last item must each open themselves.
  if (l.says) {
    await v.page.goto(new URL(l.at, base).href, { waitUntil: "load" }); await still(v.page);
    const { ids } = await onPage(v.page, l);
    for (const x of new Set([ids[0], ids[Math.floor(ids.length / 2)], ids.at(-1)].filter((x) => byId.has(x)))) {
      await v.page.goto(new URL(l.at, base).href, { waitUntil: "load" }); await still(v.page);
      const links = v.page.locator(l.link).filter({ visible: true }), n = await links.evaluateAll((es, x) => es.findIndex((e) => { const u = new URL(e.href); return decodeURIComponent(u.pathname + u.search) === x; }), x);
      // What the person reads on the row, not the address behind it: a link can carry another item's address.
      const row = await links.nth(n).evaluate((e) => (e.closest("li,article,tr,[role=row],[role=listitem],[data-item]") ?? e).innerText);
      const read = all.filter((y) => l.says(y).every((w) => row.includes(w))), want = read.find((y) => id(y) === x) ?? read[0] ?? byId.get(x);
      await links.nth(n).click(); await v.page.waitForTimeout(300); await still(v.page); opened++;
      const text = await words(v.page), lost = l.says(want).filter((w) => !text.includes(w));
      if (lost.length || (l.itself && !(await l.itself(v.page, want)))) fault(l.at, `"${l.says(want).join(" v ")}" opens something else (${nameOf(v.page.url())}${lost.length ? `, without "${lost.join('", "')}"` : ""})`);
    }
  }
  for (const m of v.missing) notes.add(`${l.at} asked for ${m}, which is not saved`);
  await v.ctx.close();
}

// ---------- a save is sent once ----------
async function once(s) {
  // slow: the save takes a while. next: the save is done, and whatever comes after it is slow. lost: the answer never arrives.
  for (const kind of ["slow", "next"]) {
    let sent = 0;
    const before = (ctx) => ctx.route("**/*", async (r) => {
      const q = r.request(), save = q.method() !== "GET" && nameOf(q.url()).split("?")[0] === s.sends;
      if (save) { sent++; if (kind === "slow") await new Promise((d) => setTimeout(d, 1500)); return r.fulfill({ json: s.answer ?? {} }).catch(() => {}); }
      if (sent && kind === "next" && new URL(q.url()).origin === base.origin) { await new Promise((d) => setTimeout(d, 6000)); }
      return r.fallback().catch(() => {});
    });
    const v = await open(s.at, { before });
    for (const [k, t] of Object.entries(s.fill ?? {})) await v.page.getByLabel(k, { exact: true }).fill(t);
    const b = v.page.getByRole("button", { name: s.press, exact: true });
    // Pressed the way an impatient person does: again and again, until the button is off or gone.
    for (let i = 0; i < 8; i++) { if (await b.count() && await b.first().isEnabled().catch(() => false)) await b.first().click({ timeout: 500, noWaitAfter: true }).catch(() => {}); await v.page.waitForTimeout(300); }
    views++;
    const how = kind === "slow" ? "while the save is slow" : "while the page after it is slow";
    if (!sent) fault(s.at, `"${s.press}" sent nothing to ${s.sends}, so the save was not tested`);
    else if (sent > 1) fault(s.at, `"${s.press}" saves ${sent} times when pressed again ${how}`);
    await v.ctx.close();
  }
}

const stop = await serve(opt("--serve"), base), failedBrowsers = [];
try {
  for (const name of opt("--browser", process.env.BROWSERS || "chromium").split(",")) {
    browser = await openBrowser(name);
    const had = faults.size, jobs = [...pages.map((p) => [p, () => failed(p)]), ...lists.map((l) => [l.at, () => compare(l)]), ...saves.map((s) => [s.at, () => once(s)])];
    await Promise.all(Array.from({ length: Number(opt("--parallel", process.env.GITHUB_ACTIONS ? 4 : 2)) }, async () => {
      for (let j; (j = jobs.shift()); ) try { await j[1](); } catch (e) { fault(j[0], `a check stopped early: ${e.message.split("\n")[0]}`); }
    }));
    await browser.close();
    if (faults.size > had) failedBrowsers.push(name);
  }
} finally { stop(); }
for (const n of notes) console.log(`NOTE ${n}`);
console.log(`Compared ${views} views with the data, opened ${opened} items: ${pages.length} pages with failing data, ${lists.length} lists, ${saves.length} saves`);
for (const f of faults.keys()) console.log(`FAULT ${f}`);
console.log(faults.size ? `${faults.size} faults (${failedBrowsers.join(", ")})` : "No faults found");
process.exit(faults.size ? 1 : 0);
