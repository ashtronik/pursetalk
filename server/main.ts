import { serve } from "@hono/node-server";
import { openApp } from "./app.ts";
import { readConfig } from "./config.ts";

const port = Number(process.env["PORT"] ?? 8080), config = readConfig();
const app = openApp({ data: process.env["DATA_DIR"] ?? "data", web: "dist", config, ipHeader: process.env["IP_HEADER"] ?? "" });
const off = (["deepgram", "pinecone", "box", "workos", "gemini", "openrouter"] as const).filter((s) => !config[s]);
const server = serve({ fetch: app.fetch, port }, () => console.log(`PurseTalk is ready on port ${port}${off.length ? `, without ${off.join(", ")}` : ""}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      app.close();
      process.exit(0);
    });
    if ("closeIdleConnections" in server) server.closeIdleConnections();
  });
}
