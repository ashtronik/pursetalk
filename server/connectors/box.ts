import type { Config } from "../config.ts";
import { call, dig, Down, sendJson } from "./http.ts";
import { safeSpace } from "./pinecone.ts";

const FOLDER = "PurseTalk locked files";

/** Keeps files in Box. They are locked before they get here (see lock.ts), and their names say nothing about the person. */
export function openBox(c: Config) {
  const at = (path: string) => c.box && c.box + path, folders = new Map<string, Promise<string>>();

  /** Makes something, or finds the one that is already there: a lost answer must not make a second one. */
  async function made(work: Promise<{ json: () => unknown }>, ...path: (string | number)[]): Promise<string> {
    let id: unknown;
    try {
      id = dig((await work).json(), ...path);
    } catch (e) {
      if (!(e instanceof Down) || e.status !== 409) throw e;
      const there = dig(JSON.parse(e.body) as unknown, "context_info", "conflicts");
      id = dig(Array.isArray(there) ? (there as unknown[])[0] : there, "id");
    }
    if (typeof id !== "string") throw new Down("box", "broken");
    return id;
  }

  function folder(name: string, inside: () => Promise<string>): Promise<string> {
    let found = folders.get(name);
    if (!found) {
      found = inside().then((parent) => made(call("box", at("/2.0/folders"), sendJson({ name, parent: { id: parent } })), "id"));
      folders.set(name, found);
      found.catch(() => folders.delete(name));
    }
    return found;
  }

  return {
    save: async (space: string, name: string, locked: Uint8Array): Promise<string> => {
      safeSpace(space);
      const parent = await folder(space, () => folder(FOLDER, () => Promise.resolve("0"))), form = new FormData();
      form.append("attributes", JSON.stringify({ name, parent: { id: parent } })); // Box wants the description first
      form.append("file", new Blob([Buffer.from(locked)]), name);
      return made(call("box", at("/upload/files/content"), { method: "POST", body: form }, { limit: 20_000 }), "entries", 0, "id");
    },
    read: async (id: string): Promise<Buffer> => {
      if (!/^\w+$/.test(id)) throw new Error("That is not a file.");
      return (await call("box", at(`/2.0/files/${id}/content`), {}, { limit: 20_000 })).bytes;
    },
  };
}
export type Box = ReturnType<typeof openBox>;
