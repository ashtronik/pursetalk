/** TEMPORARY, only on the fix branch: one cold start per machine. MODE=plain: a bare page; app: PurseTalk; warm: PurseTalk after the browser has drawn a bare page. */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { webkit } from "playwright";

const mode = process.env.MODE, watch = () => { window.__gap = 0; let last = performance.now(); const tick = () => { const t = performance.now(); window.__gap = Math.max(window.__gap, t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); };
const bare = createServer((_, r) => r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Bare</title><h1>Bare page</h1><a href='#x'>Try it</a>")).listen(4170);
const app = [4181, 4182].map((port) => spawn(process.execPath, ["scripts/practice.ts"], { env: { ...process.env, PORT: String(port), DAY: "2026-12-29" }, stdio: ["ignore", "pipe", "inherit"] }));
await Promise.all(app.map((s) => new Promise((go) => s.stdout.once("data", go))));
const browser = await webkit.launch();
const draw = async (label, url, viewport, hasTouch) => {
  const context = await browser.newContext({ viewport, hasTouch, isMobile: hasTouch }), page = await context.newPage(), t = Date.now();
  await page.addInitScript(watch); await page.goto(url); const loaded = Date.now() - t;
  await page.getByRole("link", { name: "Try it", exact: true }).first().click({ timeout: 30_000 }); const clicked = Date.now() - t - loaded;
  console.log(`MEASURED ${mode} ${label}: click took ${clicked} ms, longest time without drawing ${Math.round(await page.evaluate(() => window.__gap))} ms`);
  await context.close();
};
const both = (label, one, two) => Promise.all([draw(`${label} laptop`, one, { width: 1280, height: 800 }, false), draw(`${label} phone`, two, { width: 390, height: 844 }, true)]);
if (mode !== "app") await both("bare", "http://localhost:4170", "http://localhost:4170");
if (mode !== "plain") await both("app", "http://localhost:4181", "http://localhost:4182");
await browser.close(); bare.close(); app.forEach((s) => s.kill("SIGTERM")); process.exit(0);
