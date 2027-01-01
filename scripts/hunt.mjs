/** TEMPORARY, only on the fix branch: what makes the first drawing of our page slow in Safari's engine on Linux? */
import { execSync, spawn } from "node:child_process";
import { webkit } from "playwright";

const sh = (c) => execSync(c, { encoding: "utf8", shell: "/bin/bash" }).trim(), watch = () => { window.__gap = 0; let last = performance.now(); const tick = () => { const t = performance.now(); window.__gap = Math.max(window.__gap, t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); };
const server = spawn(process.execPath, ["scripts/practice.ts"], { env: { ...process.env, PORT: "4181", DAY: "2026-12-29" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((go) => server.stdout.once("data", go));
const visit = async (label, { css = "", fonts = true, env = {} } = {}) => {
  const browser = await webkit.launch({ env: { ...process.env, ...env } }), page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.addInitScript(watch);
  if (css) await page.route("http://localhost:4181/", async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: (await a.text()).replace("</head>", `<style>${css}</style></head>`), headers: { ...a.headers(), "content-security-policy": "" } }); });
  if (!fonts) await page.route("**/*.woff2", (r) => r.abort());
  await page.goto("http://localhost:4181/"); const t = Date.now(); await page.getByRole("link", { name: "Try it", exact: true }).first().click({ timeout: 30_000 });
  console.log(`MEASURED ${label}: click ${Date.now() - t} ms, freeze ${Math.round(await page.evaluate(() => window.__gap))} ms`);
  await browser.close();
};
const saved = "find ~/.cache ~/.local /tmp /var/cache/fontconfig -type f -newer /tmp/mark 2>/dev/null | grep -v pursetalk-practice | sed -E 's#/[^/]*$##' | sort | uniq -c | sort -rn | head -15";
sh("touch /tmp/mark; sleep 1"); await visit("1 fresh machine"); console.log(`MEASURED files saved by the first visit:\n${sh(saved).split("\n").map((l) => `MEASURED   ${l}`).join("\n")}`);
await visit("2 second launch");
const wipe = { mesa: "rm -rf ~/.cache/mesa_shader_cache*", fonts: "rm -rf ~/.cache/fontconfig" };
for (const k of Object.keys(wipe)) { sh(wipe[k]); await visit(`3 after clearing ${k}`); }
await visit("4 shader cache switched off", { env: { MESA_SHADER_CACHE_DISABLE: "true" } });
const off = { env: { MESA_SHADER_CACHE_DISABLE: "true" } }, all = "*,*::before,*::after";
const without = { "nothing removed": {}, "shadows": { css: `${all}{box-shadow:none!important}` }, "drawings (svg)": { css: "svg{display:none!important}" }, "dashed lines": { css: `${all}{border-style:solid!important}` }, "round corners": { css: `${all}{border-radius:0!important}` }, "our font": { fonts: false }, "movement": { css: `${all}{animation:none!important;transition:none!important}` }, "shadows, drawings, dashes and corners": { css: `${all}{box-shadow:none!important;border-style:solid!important;border-radius:0!important}svg{display:none!important}` } };
for (const round of [1, 2]) for (const [k, v] of Object.entries(without)) await visit(`5 no disk cache, without ${k} (${round})`, { ...off, ...v });
server.kill("SIGTERM"); process.exit(0);
