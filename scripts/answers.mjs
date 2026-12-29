// Shared by the browser tests: opens a browser, and lets pages run on answers saved earlier, so that a slow line,
// a quiet day or a price that moved can't change a result. The clock is set to the moment the answers were saved.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The project's own description of its pages (scripts/pages.mjs), or an empty one. */
export const readPages = async (file = "scripts/pages.mjs") => (existsSync(file) ? (await import(pathToFileURL(path.resolve(file)))).default : {});
export const openBrowser = (name = "chromium") => createRequire(path.join(process.cwd(), "package.json"))("playwright")[name].launch();

export const nameOf = (url) => { const u = new URL(url); return u.pathname + u.search; };
/** The first saved or made-up answer for an address, already read. */
export const reader = (saved) => (name) => { const a = saved.answers[name]; if (!a) throw new Error(`No saved answer for ${name}. Save the answers again.`); return JSON.parse(a.body); };
export const readSaved = (file) => { if (!existsSync(file)) throw new Error(`${file} is missing. Make it with: node scripts/page-data.mjs --save https://the-site`); return JSON.parse(readFileSync(file, "utf8")); };

const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** Every list in the answer emptied: what a page gets when there is nothing to show. */
export const emptied = (x) => (Array.isArray(x) ? [] : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, emptied(v)])) : x);

/** Answers from the saved file. `change(name, body)` may return {status, body} instead; `made(name, get)` fills in what was not saved.
    Anything else that isn't part of the site's own files is refused and written down in `missing`. */
export async function useSaved(ctx, origin, saved, { change, made, missing = new Set() } = {}) {
  const get = reader(saved);
  // Only the date is moved, and it keeps running: a clock that stands still freezes animations halfway.
  await ctx.addInitScript((at) => {
    const Real = Date, gap = at - Real.now();
    globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + gap); } static now() { return Real.now() + gap; } };
  }, saved.at);
  await ctx.route("**/*", async (route) => {
    const q = route.request(), u = new URL(q.url()), name = nameOf(q.url());
    if (u.origin !== origin) {
      if (q.isNavigationRequest()) return route.fallback();
      if (q.resourceType() === "image") return route.fulfill({ contentType: "image/png", body: PICTURE });
      return route.abort();
    }
    if (!["fetch", "xhr"].includes(q.resourceType())) return route.fallback();
    const a = q.method() === "GET" ? saved.answers[name] : null, own = a ? null : await made?.(name, get, q);
    if (!a && own == null) { missing.add(`${q.method()} ${name}`); return route.fulfill({ status: 503, json: { error: "not saved" } }); }
    const body = a ? a.body : JSON.stringify(own), other = await change?.(name, body);
    return route.fulfill({ status: other?.status ?? a?.status ?? 200, headers: { "content-type": "application/json", ...(a?.headers ?? { date: new Date(saved.at).toUTCString() }) }, body: other?.body ?? body });
  });
  return missing;
}

/** Starts the site if asked to, and waits until it answers. Returns a function that stops it. */
export async function serve(command, base) {
  const server = command && spawn(command, { shell: true, detached: true, stdio: "ignore" });
  const stop = () => { try { if (server) process.kill(-server.pid); } catch { /* already gone */ } };
  for (let i = 0; ; i++) {
    try { await fetch(base); return stop; } catch { if (i > 60) { stop(); throw new Error(`Nothing answers at ${base}`); } await new Promise((r) => setTimeout(r, 1000)); }
  }
}
