import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { Db } from "./db/open.ts";

export function makeApp(db: Db, web: string) {
  const app = new Hono();
  app.use(secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] } }));

  /** Says "ok" only when the database really answers. The deploy script and the daily check read this. */
  app.get("/healthz", (c) => {
    c.header("Cache-Control", "no-store");
    db.prepare("SELECT count(*) FROM users").get();
    return c.json({ ok: true });
  });

  app.use(serveStatic({ root: web }));
  app.notFound((c) => c.text("This page isn’t here.", 404));
  app.onError((e, c) => {
    console.error(e);
    return c.text("Something went wrong. Please try again.", 500);
  });
  return app;
}
