import { createHash, randomBytes } from "node:crypto";
import type { Config } from "../config.ts";
import { call, dig, Down, sendJson } from "./http.ts";

export interface SignedIn {
  id: string;
  email: string;
  name: string;
  /** WorkOS's own number for this sign-in, needed to end it there too. */
  session: string;
  refresh: string;
}

function read(o: unknown): SignedIn {
  const text = (...path: string[]) => {
    const v = dig(o, ...path);
    return typeof v === "string" ? v : "";
  };
  // The token came straight from WorkOS over a locked line, so it is only read here, not checked again.
  const inside = text("access_token").split(".")[1] ?? "";
  let session: unknown;
  try {
    session = dig(JSON.parse(Buffer.from(inside, "base64url").toString()), "sid");
  } catch {
    session = undefined;
  }
  const it = { id: text("user", "id"), email: text("user", "email"), name: text("user", "first_name"), session: typeof session === "string" ? session : "", refresh: text("refresh_token") };
  if (!it.id || !it.email || !it.refresh || !it.session) throw new Down("workos", "broken");
  return it;
}

/** Sign-in with WorkOS AuthKit. PKCE proves that the browser that comes back is the one that left, without a secret. */
export function openWorkos(c: Config) {
  const auth = (body: Record<string, string>) => call("workos", c.workosClient && `${c.workosApi}/user_management/authenticate`, sendJson({ client_id: c.workosClient, ...body }), { tries: 1 }); // a code or refresh token works once
  return {
    ready: Boolean(c.workosClient),
    start(): { url: string; state: string; verifier: string } {
      const verifier = randomBytes(48).toString("base64url"), state = randomBytes(24).toString("base64url");
      const q = new URLSearchParams({
        client_id: c.workosClient, redirect_uri: `${c.appUrl}/callback`, response_type: "code", provider: "authkit", state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
      });
      return { url: `${c.workosApi}/user_management/authorize?${q}`, state, verifier };
    },
    async finish(code: string, verifier: string): Promise<SignedIn> {
      return read((await auth({ grant_type: "authorization_code", code, code_verifier: verifier })).json());
    },
    /** Null means WorkOS ended this sign-in. An outage throws instead, so nobody is signed out by one. */
    async refresh(token: string): Promise<SignedIn | null> {
      try {
        return read((await auth({ grant_type: "refresh_token", refresh_token: token })).json());
      } catch (e) {
        if (e instanceof Down && e.kind === "refused") return null;
        throw e;
      }
    },
    end: (session: string) => `${c.workosApi}/user_management/sessions/logout?session_id=${encodeURIComponent(session)}`,
    async remove(id: string): Promise<void> {
      try {
        await call("workos", c.workos && `${c.workos}/user_management/users/${encodeURIComponent(id)}`, { method: "DELETE" });
      } catch (e) {
        if (!(e instanceof Down && e.status === 404)) throw e; // already gone
      }
    },
  };
}
export type Workos = ReturnType<typeof openWorkos>;
