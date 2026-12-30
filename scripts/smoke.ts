/** Starts the real program on an empty folder, visits it like a browser would, stops it, and starts it again on the same data. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PATHS } from "../shared/paths.ts";

const dir = mkdtempSync(join(tmpdir(), "pursetalk-smoke-")), data = join(dir, "data");
const port = await new Promise<number>((done) => {
  const s = createServer().listen(0, () => {
    const a = s.address();
    s.close(() => done(typeof a === "object" && a ? a.port : 0));
  });
});
const site = `http://127.0.0.1:${port}`;

async function start(): Promise<ChildProcess> {
  const p = spawn(process.execPath, ["server/main.ts"], { env: { ...process.env, PORT: String(port), DATA_DIR: data }, stdio: ["ignore", "inherit", "inherit"] });
  for (let n = 0; n < 100; n++) {
    if (p.exitCode !== null) throw new Error("The program stopped while starting.");
    if (await fetch(site + "/healthz").then((r) => r.ok, () => false)) return p;
    await new Promise((go) => setTimeout(go, 100));
  }
  p.kill();
  throw new Error("The program did not answer within 10 seconds.");
}
const stop = (p: ChildProcess) => new Promise<number | null>((done) => {
  p.on("exit", done);
  p.kill("SIGTERM");
});

let running: ChildProcess | undefined;
try {
  running = await start();
  const page = await fetch(site + "/"), html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<div id="root">/);
  assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  const files = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((m) => m[1]!);
  for (const kind of [".js", ".css", ".svg"]) assert.ok(files.some((f) => f.endsWith(kind)), `the page asks for its ${kind} file`);
  for (const f of files) assert.equal((await fetch(site + f)).status, 200, f);
  for (const path of PATHS) assert.equal((await fetch(site + path)).status, 200, path);
  assert.equal((await fetch(site + "/no-such-page")).status, 404);
  for (const secret of ["/../package.json", "/%2e%2e/data/purse.db", "/data/purse.db", "/.env"]) assert.equal((await fetch(site + secret)).status, 404, secret);
  assert.equal(await stop(running), 0, "it closes cleanly");
  assert.ok(existsSync(join(data, "purse.db")));
  assert.equal((statSync(join(data, "purse.db")).mode & 0o777).toString(8), "600", "only the app can read the data");
  running = await start();
  assert.equal(await stop(running), 0);
  console.log("The program starts, answers, hides its files, stops cleanly and starts again on the same data.");
} finally {
  running?.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
}
