import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import type { Config } from "../server/config.ts";

export interface Seen {
  method: string;
  path: string;
  type: string;
  body: Buffer;
}
type Answer = { status?: number; body?: string | Uint8Array; type?: string; wait?: number; cut?: boolean; hang?: boolean };
export type Reply = Answer | ((seen: Seen) => Answer | Promise<Answer>);

/** A real web server on this computer that stands in for the outside services and misbehaves when a test tells it to. */
export class Fake {
  readonly seen: Seen[] = [];
  private readonly plans: { match: string; replies: Reply[] }[] = [];
  url = "";

  /** Answers paths containing `match`, one reply after another; the last one repeats. The newest rule wins. */
  on(match: string, ...replies: Reply[]): this {
    this.plans.unshift({ match, replies });
    return this;
  }

  calls = (match: string) => this.seen.filter((s) => `${s.method} ${s.path}`.includes(match));

  config = (more: Partial<Config> = {}): Config => ({
    appUrl: "http://localhost:8080", deepgram: `${this.url}/deepgram`, pinecone: `${this.url}/pinecone`, pineconeIndex: "test-index", box: `${this.url}/box`, workos: `${this.url}/workos`, workosApi: `${this.url}/workos-public`,
    workosClient: "client_test", gemini: `${this.url}/gemini`, openrouter: `${this.url}/openrouter`, ...more,
  });

  readonly handle = (req: IncomingMessage, res: ServerResponse) => {
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      const seen: Seen = { method: req.method ?? "", path: decodeURIComponent(req.url ?? ""), type: req.headers["content-type"] ?? "", body: Buffer.concat(parts) };
      this.seen.push(seen);
      const plan = this.plans.find((p) => `${seen.method} ${seen.path}`.includes(p.match)), next = plan && (plan.replies.length > 1 ? plan.replies.shift() : plan.replies[0]);
      const answer = next === undefined ? { status: 404, body: "no such address" } : typeof next === "function" ? next(seen) : next;
      void Promise.resolve(answer).then((a: Answer) => setTimeout(() => {
        if (a.cut) return void res.destroy();
        res.writeHead(a.status ?? 200, { "content-type": a.type ?? "application/json" });
        if (a.hang) return void res.write("{"); // starts to answer and never finishes
        res.end(a.body ?? "{}");
      }, a.wait ?? 0));
    });
  };
}

export async function fake(t: TestContext): Promise<Fake> {
  const f = new Fake(), server = createServer(f.handle);
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return f;
}

export const json = (o: unknown, status = 200): Answer => ({ status, body: JSON.stringify(o) });
