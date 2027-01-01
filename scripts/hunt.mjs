/** TEMPORARY, only on the fix branch: repeats the first step of flows.mjs from a cold start, and prints everything when it fails. */
import { spawn } from "node:child_process";
import { loadavg } from "node:os";
import { webkit } from "playwright";

const times = Number(process.env.TIMES ?? 40);
const probe = () => {
  const p = (window.__p = { frames: 0, gaps: [], last: 0, events: [] });
  const tick = (t) => { p.frames++; if (p.last && t - p.last > 200) p.gaps.push([Math.round(p.last), Math.round(t)]); p.last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  for (const e of ["pointerdown", "click", "visibilitychange", "resize"]) addEventListener(e, (x) => p.events.push([e, Math.round(performance.now()), x.target?.className ?? ""]), true);
};
const look = () => { const a = [...document.querySelectorAll("a")].find((x) => x.textContent === "Try it"), r = a?.getBoundingClientRect(), on = r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { now: Math.round(performance.now()), path: location.pathname, seen: document.visibilityState, fonts: document.fonts.status, box: r && [r.x, r.y, r.width, r.height].map(Math.round), on: on && `${on.tagName}.${on.className?.baseVal ?? on.className}`, probe: window.__p && { ...window.__p, last: Math.round(window.__p.last) } }; };

async function one(browser, n, name, port, viewport, hasTouch) {
  const server = spawn(process.execPath, ["scripts/practice.ts"], { env: { ...process.env, PORT: String(port), DAY: "2026-12-29" }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((go) => server.stdout.once("data", go));
  const context = await browser.newContext({ viewport, hasTouch, isMobile: hasTouch, timezoneId: "Africa/Lagos", locale: "en-US" }), page = await context.newPage(), t0 = Date.now(), at = () => Date.now() - t0;
  if (n % 2) await page.addInitScript(probe); // every other time without it, in case watching changes the result
  page.setDefaultTimeout(5000);
  let failed = false;
  try {
    await page.goto(`http://localhost:${port}`); const loaded = at();
    await page.getByRole("link", { name: "Try it", exact: true }).filter({ visible: true }).first().click(); const clicked = at();
    await page.getByText("Step 1 of 2").first().waitFor();
    console.log(`${n} ${name} ok loaded ${loaded} clicked ${clicked} step ${at()}`);
  } catch (e) {
    failed = true;
    console.log(`${n} ${name} FAILED at ${at()} load ${loadavg()[0].toFixed(1)}\n${e.message}`);
    for (const wait of [0, 3000]) { await page.waitForTimeout(wait); console.log("  state", JSON.stringify(await Promise.race([page.evaluate(look), new Promise((go) => setTimeout(go, 4000, "no answer from the page"))]))); }
    const again = Date.now(); await page.getByRole("link", { name: "Try it", exact: true }).first().click({ timeout: 20_000 }).then(() => console.log(`  a second click worked after ${Date.now() - again}`), (x) => console.log(`  a second click failed too\n${x.message}`));
  }
  server.kill("SIGTERM"); await context.close();
  return failed;
}
let bad = 0;
for (let n = 1; n <= times; n++) {
  const browser = await webkit.launch();
  bad += (await Promise.all([one(browser, n, "laptop", 4181, { width: 1280, height: 800 }, false), one(browser, n, "phone", 4182, { width: 390, height: 844 }, true)])).filter(Boolean).length;
  await browser.close();
}
console.log(`RESULT ${bad} failed of ${times * 2}`);
process.exit(bad ? 1 : 0);
