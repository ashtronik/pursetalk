export type Service = "deepgram" | "pinecone" | "box" | "workos" | "gemini" | "openrouter";

/** off = not set up, offline = can't be reached, busy = its own trouble or limit, slow = our time limit, refused = it said no, broken = an answer we can't use. */
export type Fault = "off" | "offline" | "busy" | "slow" | "refused" | "broken";

/** An outside service didn't do its job. The message never holds what was sent or answered: that can be private. */
export class Down extends Error {
  readonly service: Service;
  readonly kind: Fault;
  readonly status: number;
  /** The start of a refusal, for code that needs it. Never log it. */
  readonly body: string;
  constructor(service: Service, kind: Fault, status = 0, body = "") {
    super(`${service}: ${kind}${status ? ` (${status})` : ""}`);
    this.service = service;
    this.kind = kind;
    this.status = status;
    Object.defineProperty(this, "body", { enumerable: false });
    this.body = body;
  }
}

export interface Answer {
  status: number;
  bytes: Buffer;
  json: () => unknown;
}

export interface Rules {
  /** Milliseconds for the whole answer, per try. */
  limit?: number;
  tries?: number;
  /** Milliseconds between tries. */
  pause?: number;
  /** The largest answer in bytes. */
  most?: number;
}

const BUSY = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Calls a service. Short outages are tried again; a refusal or a slow answer is not. */
export async function call(service: Service, url: string, init: RequestInit = {}, { limit = 8000, tries = 2, pause = 300, most = 20_000_000 }: Rules = {}): Promise<Answer> {
  if (!/^https?:/.test(url)) throw new Down(service, "off");
  for (let n = 1; ; n++) {
    try {
      return await once(service, url, init, limit, most);
    } catch (e) {
      if (!(e instanceof Down) || (e.kind !== "busy" && e.kind !== "offline") || n >= tries) throw e;
      await new Promise((go) => setTimeout(go, pause * n));
    }
  }
}

async function once(service: Service, url: string, init: RequestInit, limit: number, most: number): Promise<Answer> {
  const signal = AbortSignal.timeout(limit), parts: Uint8Array[] = [];
  let status = 0, size = 0;
  try {
    const r = await fetch(url, { ...init, signal });
    status = r.status;
    if (r.body) for await (const part of r.body) {
      size += part.length;
      if (size > most) throw new Down(service, "broken", status);
      parts.push(part);
    }
  } catch (e) {
    throw e instanceof Down ? e : new Down(service, signal.aborted ? "slow" : "offline");
  }
  const bytes = Buffer.concat(parts);
  if (BUSY.has(status)) throw new Down(service, "busy", status);
  if (status < 200 || status > 299) throw new Down(service, "refused", status, bytes.toString("utf8", 0, 2000));
  return {
    status, bytes, json: () => {
      try {
        return JSON.parse(bytes.toString()) as unknown;
      } catch {
        throw new Down(service, "broken", status);
      }
    },
  };
}

export const sendJson = (body: unknown, method = "POST"): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Follows a path through an answer nobody promised the shape of. */
export function dig(value: unknown, ...path: (string | number)[]): unknown {
  let at = value;
  for (const step of path) {
    if (typeof at !== "object" || at === null) return undefined;
    at = (at as Record<string | number, unknown>)[step];
  }
  return at;
}
