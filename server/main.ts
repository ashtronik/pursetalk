import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { makeApp } from "./app.ts";
import { openDb } from "./db/open.ts";

const port = Number(process.env["PORT"] ?? 8080), data = process.env["DATA_DIR"] ?? "data";
if (data !== ":memory:") mkdirSync(data, { recursive: true, mode: 0o700 });
const db = openDb(data === ":memory:" ? data : join(data, "purse.db"));
const server = serve({ fetch: makeApp(db, "dist").fetch, port }, () => console.log(`PurseTalk is ready on port ${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    if ("closeIdleConnections" in server) server.closeIdleConnections();
  });
}
