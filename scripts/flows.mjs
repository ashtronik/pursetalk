/** Goes through the built app like a person, on a laptop and a phone at once: every pop-up opened, every kind of change made, and the result read from the screen.
 *   npm run data, or node scripts/flows.mjs [--shots folder]     Needs `npm run build` first. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium, webkit } from "playwright";

const at = process.argv.indexOf("--shots"), shots = at > 0 ? process.argv[at + 1] : "";
if (shots) mkdirSync(shots, { recursive: true });
const safari = process.env.BROWSERS === "webkit"; // Safari's engine has no pretend microphone, so there only the refusal is tried
const browser = safari ? await webkit.launch() : await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const POPS = ["ask", "afford", "done", "urgent", "receipt", "mic", "pay", "balance", "delete", "limit", "entry", "paid", "move", "bill", "goal", "trip", "draft", "checkup", "report"];

/** GitHub's machine has no graphics card: Linux prepares every kind of shadow in software the first time it is drawn, and the page stands still meanwhile, up to 6 s (measured Jan 1, 2027).
 *  That is the machine, not the app, so each page is drawn once before anything is timed. It ends when the page draws smoothly, and fails when it never does. */
async function firstDraw(name, site, viewport, hasTouch) {
  const context = await browser.newContext({ viewport, hasTouch, isMobile: hasTouch }), page = await context.newPage(), start = Date.now();
  page.setDefaultTimeout(30_000);
  for (const path of ["/", "/home", "/talk", "/plan"]) {
    await page.goto(site + path); await page.locator("h1").first().waitFor({ state: "attached" });
    await page.evaluate(() => new Promise((go, no) => { let last = performance.now(), smooth = 0; const end = last + 25_000, tick = () => { const t = performance.now(); smooth = t - last < 200 ? smooth + 1 : 0; last = t; if (smooth >= 10) go(); else if (t > end) no(new Error("the page never drew smoothly")); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); }));
  }
  console.log(`${name}: drawing the pages for the first time took ${Date.now() - start} ms`);
  await context.close();
}

async function run(name, port, viewport, hasTouch) {
  const site = `http://localhost:${port}`, server = spawn(process.execPath, ["scripts/practice.ts"], { env: { ...process.env, PORT: String(port), DAY: "2026-12-29" }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((go, no) => { server.stdout.once("data", go); server.once("exit", () => no(new Error("The practice app stopped."))); });
  const context = await browser.newContext({ viewport, hasTouch, isMobile: hasTouch, ...(safari ? {} : { permissions: ["microphone"] }), timezoneId: "Africa/Lagos", locale: "en-US" }), page = await context.newPage(), errors = [], seen = new Set(), faults = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  const dlg = page.locator(".dlg"), toast = page.locator(".toast"), tap = (label, where = page) => where.getByRole("button", { name: label, exact: true }).first().click(), link = (label) => page.getByRole("link", { name: label, exact: true }).filter({ visible: true }).first().click();
  const says = async (text, where = page.locator(".shell")) => { for (let n = 0; n < 50; n++) { if ((await where.innerText()).replace(/\s+/g, " ").includes(text)) return; await page.waitForTimeout(100); } assert.fail(`expected “${text}”, saw: ${(await where.innerText()).replace(/\s+/g, " ").slice(0, 500)}`); };
  const closed = () => dlg.waitFor({ state: "detached" }), fill = (label, value) => dlg.getByLabel(label, { exact: true }).fill(value), type = async (words) => { await page.getByLabel("Type what you spent or want").fill(words); await tap("Send"); };
  const popup = async (kind, tag = "") => {
    await page.locator(`.dlg.p-${kind}`).waitFor();
    seen.add(kind);
    await page.waitForTimeout(100); await dlg.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished))); // it slides in from 14 px below; on a slow machine that takes longer than any fixed wait
    const box = await dlg.boundingBox(), inside = box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1;
    assert.ok(inside, `${kind} is wholly on the screen`);
    await dates();
    assert.ok(await dlg.evaluate((d) => d.contains(document.activeElement)), `${kind} has the focus`);
    assert.equal(await page.evaluate(() => [document.scrollingElement, document.querySelector(".app"), document.querySelector(".shell")].reduce((n, e) => n + e.scrollTop + e.scrollHeight - e.clientHeight, 0)), 0, "the frame itself can't be pushed out of place");
    assert.equal(await toast.innerText(), "", "no message lies over the pop-up");
    if (shots) { await page.screenshot({ path: `${shots}/${name}-${String(seen.size).padStart(2, "0")}-${kind}${tag}.png` }); }
  };
  /** An iPhone's own date box ignores our width and pokes out of its card (seen on a real one, Jan 1, 2027), and it shows nothing at all when empty. */
  const dates = async () => {
    for (const d of await page.locator("input[type=date]").all()) {
      const got = await d.evaluate((e) => ({ look: getComputedStyle(e).appearance, width: e.offsetWidth, room: e.parentElement.clientWidth, empty: e.value === "", marked: e.hasAttribute("data-empty") }));
      assert.equal(got.look, "none", "a date box has our look, not the phone's own");
      assert.ok(got.width <= got.room, "a date box fits its card");
      assert.equal(got.marked, got.empty, "an empty date box says so");
    }
  };
  /** The conversation scrolls inside the page on a laptop, so its box to type in is always in view. */
  const inView = async () => { const box = await page.locator(".comp").boundingBox(); assert.ok(box && box.y > viewport.height / 2 && box.y + box.height <= viewport.height, `the box to type in is in view, not at ${box?.y}`); };
  const open = async (label) => { await (hasTouch ? page.locator(".tabs.btm") : page.locator(".side")).getByRole("link", { name: label, exact: true }).click(); await page.locator(`h1`).waitFor({ state: "attached" }); };
  const step = async (what, work) => { try { await work(); } catch (e) { faults.push(`${name}: ${what}: ${e.message.slice(0, 4000)}`); await page.screenshot({ path: `${shots || "."}/fault-${name}-${faults.length}.png` }).catch(() => undefined); await page.keyboard.press("Escape"); await page.waitForTimeout(300); await page.keyboard.press("Escape"); } };

  if (safari) await step("drawing the pages once", () => firstDraw(name, site, viewport, hasTouch));
  await step("trying it from the front page", async () => {
    await page.goto(site); const ready = Date.now(); await link("Try it"); if (safari) console.log(`${name}: the first click took ${Date.now() - ready} ms`); await says("Step 1 of 2");
    assert.equal(await page.locator("input[type=date]").count(), 1, "setup asks for one date"); await dates();
    const payday = await page.getByLabel("Next payday").inputValue(); await page.getByLabel("Next payday").fill(""); await dates(); await page.getByLabel("Next payday").fill(payday);
    await page.getByLabel("In your account now").fill("abc"); await tap("Next"); await says("Add what is in your account now");
    await page.getByLabel("In your account now").fill("1912"); await page.getByLabel("Next payday").fill("2020-01-01"); await tap("Next"); await says("Choose a payday after today");
    await page.reload(); await tap("Next"); await says("Step 2 of 2");
    await tap("Add a bill"); await popup("draft"); await tap("Add bill", dlg); await says("Add a name, a date and an amount above zero.", dlg);
    await fill("Name", "Water"); await fill("Amount", "10"); await page.keyboard.press("Enter"); await closed(); await says("$1,090.00");
    await tap("Edit Water"); await tap("Delete", dlg); await closed(); await says("$1,080.00");
    await tap("Make my plan"); await says("Left today"); assert.equal(new URL(page.url()).pathname, "/home");
  });
  // From here on, a purse whose dates belong to the practice day.
  await context.clearCookies(); await page.goto(`${site}/home`);
  await step("home", async () => { await says("Good morning, Dana"); await says("$30.00"); await link("Talk to PurseTalk"); await says("Good morning, Dana. You have $30.00"); });
  await step("writing something down", async () => { await type("Coffee was 3"); await says("$27.00"); await says("Coffee was 3"); assert.equal(await page.locator(".slip .it").count(), 1); });
  await step("editing and deleting it", async () => {
    await tap("Edit Coffee"); await popup("entry"); await fill("Amount", "0"); await tap("Save changes", dlg); await says("Add a name and an amount above zero.", dlg);
    await fill("Amount", "4.50"); await page.keyboard.press("Enter"); await closed(); await says("$25.50"); await tap("Delete Coffee"); await says("Coffee deleted.", toast); await says("$30.00"); await tap("Put back"); await says("$25.50");
  });
  await step("a very long name with a very large amount", async () => {
    const send = (body) => page.evaluate(async (b) => { const r = await fetch("/api/do", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: crypto.randomUUID(), ...b }) }); if (!r.ok) throw new Error(await r.text()); return r.json(); }, body);
    const { entries } = await send({ what: "write", name: "Grandmother’s wheelchair repair deposit", amount: 12345678 });
    for (const path of ["/talk", "/activity", "/plan", "/home"]) {
      await page.goto(site + path); await says(",");
      const clash = await page.evaluate(() => [...document.querySelectorAll(".it")].flatMap((row) => { const [a, b] = [".im", ".ia"].map((c) => { const r = document.createRange(); r.selectNodeContents(row.querySelector(c)); return r.getBoundingClientRect(); }); return a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1 ? [row.innerText.replace(/\s+/g, " ")] : []; }));
      assert.deepEqual(clash, [], `a name and an amount lie on each other on ${path}`);
    }
    await send({ what: "remove", id: entries.find((e) => e.name.startsWith("Grandmother")).id }); await page.goto(`${site}/talk`); await says(".50");
  });
  await step("a want: never mind, then the wait, then keeping the money", async () => {
    await type("I want 80 for new headphones"); await popup("ask"); await says("Headphones", dlg); await page.keyboard.press("Escape"); await closed(); await says("Nothing changed");
    await type("I want 80 for new headphones"); await popup("ask"); await tap("Wait 3 hours", dlg); await closed(); await says("Sleeping on it");
    await page.reload(); await says("Sleeping on it"); await tap("It’s urgent"); await popup("urgent", "-wait"); await tap("Go back", dlg); await closed();
    if (shots) await page.screenshot({ path: `${shots}/${name}-page-waiting.png` });
    await page.locator(".dlg.p-done").waitFor({ timeout: 25_000 }); await popup("done"); await tap("Decide later", dlg); await closed(); await says("The wait is over"); await tap("Decide now"); await tap("I don’t need it now", dlg); await closed(); await says("You kept $80.00");
  });
  await step("asking first, then urgent", async () => {
    await tap("Can I afford this?"); await popup("afford"); await tap("Check my plan", dlg); await says("Add what it is and an amount above zero.", dlg); await fill("What is it?", "Desk lamp"); await fill("How much?", "60"); await page.keyboard.press("Enter"); await popup("ask", "-lamp");
    await tap("It’s urgent", dlg); await popup("urgent"); await tap("Take it now", dlg); await says("Add a few words first", dlg); await fill("Why now?", "Mine broke"); await tap("Take it now", dlg); await closed(); await says("Recorded $60.00 for Desk lamp"); await says("Mine broke");
  });
  await step("a receipt", async () => { await tap("Add a transfer receipt"); await popup("receipt"); await tap("Corner Hardware", dlg); await says("Is this right?", dlg); await popup("receipt", "-read"); await fill("What was it for?", "Paint"); await tap("Save it", dlg); await closed(); await says("Receipt saved", toast);
    const lies = await page.evaluate(() => { const [a, b] = [".toast span", ".comp"].map((q) => document.querySelector(q).getBoundingClientRect()); return a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right; });
    assert.equal(lies, false, "the short message lies over the input bar"); await says("Paint");
    await says("over today"); assert.equal(await page.locator(".today .buddy.happy").count(), 0, "the purse smiles while the day is overspent");
    await page.getByRole("button", { name: /^Edit Paint/ }).last().click(); await popup("entry", "-receipt");
    const link = await page.getByRole("link", { name: "Open the receipt" }).getAttribute("href"), file = await page.evaluate(async (u) => { const r = await fetch(u); return [r.status, r.headers.get("content-type"), (await r.arrayBuffer()).byteLength]; }, link);
    assert.equal(file[0], 200); assert.match(file[1], /^image\//); assert.ok(file[2] > 1000, "the stored receipt opens"); await page.keyboard.press("Escape"); await closed(); });
  await step("recording", async () => {
    if (!safari) {
      await tap("Record"); await page.locator(".rec").waitFor(); await inView(); if (shots) await page.screenshot({ path: `${shots}/${name}-page-recording.png` }); await tap("Cancel"); await page.locator(".rec").waitFor({ state: "detached" });
      await tap("Record"); await page.waitForTimeout(1200); await tap("Stop and send"); await says("Coffee was 3"); await page.locator(".think").waitFor({ state: "detached" });
    }
    if (await page.evaluate(() => typeof MediaRecorder === "undefined" || !("mediaDevices" in navigator))) { // the Safari engine on Linux has no recorder: the app must say so
      await tap("Record"); await says("This browser can’t record. Please type instead.", toast);
      await page.evaluate(() => { window.MediaRecorder = class {}; });
    }
    await page.evaluate(() => Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.reject(new DOMException("no", "NotAllowedError")) } })); await tap("Record"); await popup("mic"); await tap("Type instead", dlg); await closed(); await page.waitForTimeout(100); assert.equal(await page.evaluate(() => document.activeElement?.id), "say");
  });
  await step("the AI is busy, the limit, and no connection", async () => {
    const no = (status, error, say) => page.route("**/api/note", (r) => r.fulfill({ status, json: { error, say } }));
    await no(429, "limit", "That’s all the talking for today."); await type("Tea 2"); await popup("limit"); await tap("Close", dlg); await closed(); await page.unroute("**/api/note");
    await context.setOffline(true); await says("You’re offline"); await inView(); if (shots) await page.screenshot({ path: `${shots}/${name}-page-offline.png` }); await type("Tea was 2"); await says("Kept on this device", toast); await context.setOffline(false); await says("Tea was 2"); await says("I wrote down what was waiting", toast);
    await no(503, "ai-busy", "The AI is busy."); await type("Bread 2"); await says("Use the form for now."); assert.ok(await page.evaluate(() => { const real = document.querySelector(".toast"), t = real.cloneNode(); t.innerHTML = "<span>I wrote down what was waiting on this device.</span>"; real.after(t); const a = t.firstChild.getBoundingClientRect(), b = document.querySelector(".formy").getBoundingClientRect(); t.remove(); return a.bottom <= b.top || a.top >= b.bottom; }), "the short message lies over the form"); await inView(); if (shots) await page.screenshot({ path: `${shots}/${name}-page-busy.png` }); await page.unroute("**/api/note");
    await page.locator(".formy").getByLabel("What for").fill("Bread"); await page.locator(".formy").getByLabel("Amount").fill("2"); await tap("Write it down"); await says("Written down.", toast); await page.locator(".slip").getByText("Bread").waitFor();
  });
  await step("plan and trips", async () => {
    await open("Plan"); await says("December plan"); await tap("Plan a trip"); await popup("trip"); await tap("Add trip", dlg); await says("Add a name and an amount above zero.", dlg); await fill("Trip", "Book fair"); await fill("Set aside", "20"); await tap("Add trip", dlg); await closed(); await says("Book fair"); await says("$192.00");
    await tap("Open Book fair"); await popup("trip", "-edit"); await fill("What it really cost", "15"); await tap("Save changes", dlg); await closed(); await says("Trip finished"); await says("$5.00 under"); await tap("Open Book fair"); await tap("Delete", dlg); await closed(); await says("Trip deleted.");
  });
  await step("bills", async () => {
    await open("Bills"); await tap("Mark paid"); await popup("paid"); await says("Your daily amount stays", dlg).catch(() => says("daily amount", dlg)); await tap("Yes, it’s paid", dlg); await closed(); await says("Paid. Next due Feb 1"); await tap("Undo"); await says("Rent is back on your list."); await says("Due Jan 1, covered");
    await tap("Edit Phone"); await popup("bill"); await fill("Amount", "50"); await tap("Save changes", dlg); await closed(); await says("$1,018.00"); await says("Went up from $45.00"); await tap("Pause in my plan"); await says("Paused in your plan"); await tap("Edit Gym"); await tap("Put back in my plan", dlg); await closed(); await says("$67.00");
    await tap("Add a bill"); await fill("Name", "Water"); await fill("Amount", "12"); await tap("Add bill", dlg); await closed(); await says("$1,030.00"); await tap("Edit Water"); await tap("Delete", dlg); await closed(); await says("$1,018.00");
  });
  await step("the subscription check-up", async () => {
    const pick = (name, what) => dlg.getByRole("group", { name: `${name}: keep or pause` }).getByRole("button", { name: what, exact: true }).click();
    await tap("Check my subscriptions"); await popup("checkup"); await says("$804.00 a year", dlg); await says("That is $30.00 more a year.", dlg); await pick("Gym", "Pause"); await says("Pausing Gym frees $348.12 a year.", dlg); await says("Cancel with Gym before Jan 12, or it will still charge you.", dlg); await popup("checkup", "-pause");
    const said = /goes from \S+ to (\$[\d.,]+\d)/.exec(await dlg.innerText())[1]; await tap("Pause Gym", dlg); await closed(); await says(said, toast); await says("Paused. Cancel before Jan 12");
    await tap("Check my subscriptions"); await says("$455.88 a year", dlg); await pick("Gym", "Keep"); await tap("Put Gym back", dlg); await closed(); await says("$67.00");
  });
  await step("savings", async () => {
    await open("Savings"); await says("$225.00"); await tap("New goal"); await popup("goal"); await fill("Saving for", "Bike"); await fill("Target", "100"); await page.keyboard.press("Enter"); await closed(); const bike = page.locator(".goal", { hasText: "Bike" });
    await tap("Move money", bike); await popup("move"); await fill("Amount", "99999"); await tap("Put in savings", dlg); await dlg.locator(".ferr", { hasText: /.{11,}/ }).waitFor(); /* too much is refused with a reason; a slow machine needs longer than any fixed wait */ await fill("Amount", "25"); await tap("Put in savings", dlg); await closed(); await says("25% there"); await tap("Move money", bike); await fill("Amount", "25"); await tap("Take out", dlg); await closed(); await says("0% there");
    await tap("Edit Bike"); await tap("Delete", dlg); await closed(); assert.equal(await bike.count(), 0);
  });
  await step("activity", async () => {
    await open("Activity"); await tap("Money in"); assert.equal(await page.locator(".slips .it").count(), 1); await tap("Receipts"); await says("Paint"); await tap("All"); await page.getByLabel("Search entries").fill("zzz"); await says("No entries match"); await tap("Show all"); await tap("Delete Salary"); await says("Salary deleted."); await tap("Put back"); await page.getByRole("button", { name: "Delete Salary", exact: true }).waitFor(); await says("+$2,600.00");
  });
  await step("the monthly report", async () => {
    await tap("Monthly report"); await says("Money in $2,600.00", dlg); await popup("report"); await dlg.getByLabel("Month").selectOption({ label: "November 2026" }).catch(() => undefined); await dlg.getByLabel("Month").selectOption({ label: "December 2026" }); await says("Money in $2,600.00", dlg);
    const out = /Money out\s+(\S+)/.exec(await dlg.innerText())[1]; await tap("Save report", dlg); await says("Saved.", dlg);
    const link = dlg.getByRole("link", { name: "Open report" }), [tab] = await Promise.all([context.waitForEvent("page"), link.click()]); await tab.getByText("Every entry").waitFor(); await tab.close();
    const paper = await context.newPage(), broken = []; paper.on("console", (m) => m.type() === "error" && broken.push(m.text()));
    await paper.goto(site + (await link.getAttribute("href"))); const all = (await paper.locator("body").innerText()).replace(/\s+/g, " "); for (const text of ["December 2026", "Dana’s report", out, "Every entry", "Salary"]) assert.ok(all.includes(text), `the report says ${text}`);
    assert.deepEqual(broken, [], "the browser refused a part of the report"); assert.ok(await paper.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the report fits the screen"); await paper.setViewportSize({ width: 320, height: 700 }); assert.ok(await paper.evaluate(() => document.querySelector("button").getBoundingClientRect().right <= document.querySelector("h2").getBoundingClientRect().right + 1), "the PDF button stays inside the page at 320 px"); await paper.setViewportSize(viewport); assert.equal(await paper.evaluate(() => getComputedStyle(document.querySelector("main")).backgroundColor), "rgb(255, 255, 255)");
    await paper.evaluate(() => { window.print = () => { document.title = "printing"; }; }); await paper.getByRole("button", { name: "Save as PDF" }).click(); assert.equal(await paper.title(), "printing");
    if (shots) await paper.screenshot({ path: `${shots}/${name}-page-report.png`, fullPage: true }); await paper.close(); await tap("Close", dlg); await closed();
  });
  await step("settings", async () => {
    await page.getByRole("link", { name: "Settings", exact: true }).filter({ visible: true }).first().click(); await says("In your account"); const was = await page.locator(".balrow b").innerText();
    await tap("Correct my balance"); await popup("balance"); await tap("Save my balance", dlg); await says("It can be 0.", dlg); await fill("What your bank shows now", "1500"); await tap("Save my balance", dlg); await closed(); await says("$1,500.00"); await tap("Undo"); await says(was);
    await page.getByLabel("How long to wait").selectOption({ label: "1 hour" }); await says("Saved.", toast); await page.reload(); await says("In your account"); assert.equal(await page.getByLabel("How long to wait").inputValue(), "60");
    await tap("Microphone help"); await popup("mic", "-help"); await tap("Close", dlg); await closed(); assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Microphone help", "the focus goes back");
  });
  await step("payday", async () => {
    await page.getByLabel("Next payday").fill("2026-12-30"); await says("Your daily amount is updated.", toast); await fetch(`${site}/practice/later?hours=15`); await page.goto(`${site}/home`); await says("Payday is today."); if (shots) await page.screenshot({ path: `${shots}/${name}-page-payday.png` });
    await open("Talk"); await says("Is your pay in?"); await tap("Yes, it came in"); await popup("pay"); await fill("How much", "2600"); await says("a day until", dlg); await tap("Write it down", dlg); await closed(); await says("Your pay of $2,600.00 is written down."); await open("Plan"); await says("Next payday is Jan 30");
  });
  await step("deleting everything", async () => {
    await page.goto(`${site}/settings`); await tap("Delete my data"); await popup("delete"); await tap("Delete my data", dlg); await says("Type DELETE in capitals to confirm.", dlg); await fill("Type DELETE to confirm", "DELETE"); await tap("Delete my data", dlg); await says("Talk it over before you spend it"); await says("deleted.", toast); await page.goBack(); await page.waitForTimeout(400); assert.equal(await page.getByText("In your account").count(), 0, "nothing is left to see");
  });
  const missed = POPS.filter((p) => !seen.has(p));
  if (missed.length) faults.push(`${name}: pop-ups never opened: ${missed.join(", ")}`);
  faults.push(...errors.map((e) => `${name}: page error: ${e}`));
  server.kill("SIGTERM");
  await context.close();
  return faults;
}
const faults = (await Promise.all([run("laptop", 4181, { width: 1280, height: 800 }, false), run("phone", 4182, { width: 390, height: 844 }, true)])).flat();
await browser.close();
for (const f of faults) console.log(`FAULT ${f}`);
console.log(faults.length ? `${faults.length} faults` : `Every flow works on a laptop and a phone, and all ${POPS.length} pop-ups were opened.`);
process.exit(faults.length ? 1 : 0);
