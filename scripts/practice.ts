/**
 * The whole app on this computer, for looking at it and for the phone test: kept in a temporary folder, with stand-ins for every outside service.
 *   npm run preview                      starts on http://localhost:4173, as it would look today
 *   DAY=2027-01-15 npm run preview       the same app on another day
 *   /practice/later?hours=15             moves its clock on, to see what tomorrow brings
 *   FRESH=1 npm run preview              every page load starts a new purse, so that one test never changes the next
 *   SLOW=1500 npm run preview            every purse takes that many milliseconds to open, as on a slow line
 * A visitor without a purse who opens an inside page gets a demo purse first, so that every page can be opened directly.
 */
import { mkdtempSync, rmSync } from "node:fs";
import type { TestContext } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { openApp } from "../server/app.ts";
import { PATHS } from "../shared/paths.ts";
import { sample } from "../shared/sample.ts";
import { fake, json } from "../tests/fake.ts";

const fresh = process.env["FRESH"] === "1", slow = Number(process.env["SLOW"] ?? 0), port = Number(process.env["PORT"] ?? 4173), day = process.env["DAY"], site = `http://localhost:${port}`, off: (() => void)[] = [];
let ahead = 0;
const data = mkdtempSync(join(tmpdir(), "pursetalk-practice-")), start = day ? Date.parse(`${day}T09:00:00Z`) - Date.now() : 0, clock = () => Date.now() + ahead, today = new Date(Date.now() + start).toISOString().slice(0, 10);
ahead = start;
const f = await fake({ after: (work: () => void) => void off.push(work) } as unknown as TestContext);

/** Stands in for the AI: the last amount in the words, wanted or spent. */
f.on("/gemini", (seen) => {
  if (seen.body.includes("inlineData") || seen.body.includes("inline_data")) return json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ receipt: true, amount: 42, fee: 0, to: "Corner Hardware", day: today, currency: "USD" }) }] } }] });
  const body = JSON.parse(seen.body.toString()) as { contents: { parts: { text?: string }[] }[] }, said = body.contents.at(-1)?.parts.map((p) => p.text ?? "").join(" ") ?? "", want = /\bwant\b/i.test(said), amount = Number(/\d+(\.\d+)?(?!.*\d)/.exec(said)?.[0] ?? 0) || null;
  const item = { kind: want ? "want" : "spent", name: want ? "Headphones" : "Coffee", amount, times: 1, day: today, cash: /cash/i.test(said), category: want ? "Other" : "Food", match: "" };
  return json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: [item], question: "none", past: 0 }) }] } }] });
}).on("/pinecone", json({ result: { hits: [] } })).on("/v1/listen", json({ metadata: { duration: 2 }, results: { channels: [{ alternatives: [{ transcript: "Coffee was 3", confidence: 0.99 }] }] } })).on("/v1/speak", { body: Buffer.alloc(60_000), type: "audio/mpeg" });

/** Keeps what is uploaded, so that a stored receipt can be opened again. */
const stored: Buffer[] = [];
f.on("POST /box/2.0/folders", json({ id: "5" }, 201)).on("/upload/files/content", (seen) => {
  const from = seen.body.indexOf("\r\n\r\n", seen.body.indexOf('name="file"')) + 4;
  const n = stored.push(seen.body.subarray(from, seen.body.lastIndexOf("\r\n--"))) - 1;
  f.on(`GET /box/2.0/files/${n}/content`, { body: stored[n]!, type: "application/octet-stream" });
  return json({ entries: [{ id: String(n) }] }, 201);
});

const app = openApp({ data, web: "dist", config: f.config({ appUrl: site }), clock, ipHeader: "x-visitor", timers: false });
const inside = new Set<string>(PATHS.filter((p) => p !== "/" && p !== "/privacy" && !p.startsWith("/setup")));
let visitors = 0;
const server = serve({
  port,
  fetch: async (request) => {
    // Every request counts as another visitor, so that the limits per address don't end a long test.
    const headers = new Headers(request.headers), url = new URL(request.url), visitor = `visitor-${++visitors}`;
    headers.set("x-visitor", visitor);
    if (url.pathname === "/practice/later") { ahead += Number(url.searchParams.get("hours")) * 3600_000; return new Response("ok"); }
    // Real signing in happens on another site; its own tests cover it.
    if (url.pathname === "/login") return new Response("<!doctype html><title>Sign in</title><h1>The sign-in page</h1>", { headers: { "content-type": "text/html" } });
    if (slow && url.pathname === "/api/me") await new Promise((go) => setTimeout(go, slow));
    const page = request.method === "GET" && (PATHS as readonly string[]).includes(url.pathname);
    if (page && (fresh || !headers.has("cookie"))) {
      let cookie = "purse=; Max-Age=0; Path=/";
      if (inside.has(url.pathname)) {
        const start = await app.fetch(new Request(`${site}/api/try`, { method: "POST", headers: { origin: site, "content-type": "application/json", "x-visitor": visitor }, body: JSON.stringify({ ...sample(new Date(clock()).toISOString().slice(0, 10), "USD"), currency: "USD", country: "NG", zone: "Africa/Lagos" }) }));
        cookie = start.headers.getSetCookie()[0] ?? cookie;
      }
      const answer = await app.fetch(new Request(request, { headers })), out = new Response(answer.body, answer);
      out.headers.append("set-cookie", cookie);
      return out;
    }
    return app.fetch(new Request(request, { headers }));
  },
}, () => console.log(`Practice app on ${site}${day ? `, set to ${day}` : ""}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    app.close();
    off.forEach((work) => work());
    rmSync(data, { recursive: true, force: true });
    process.exit(0);
  });
}
