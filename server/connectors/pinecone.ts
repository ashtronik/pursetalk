import type { Config } from "../config.ts";
import { call, dig, Down } from "./http.ts";

/** Every person has a random space name. It is checked here because it becomes part of an address. */
export function safeSpace(space: string): string {
  if (!/^[a-z0-9-]{1,64}$/.test(space)) throw new Error("That is not a person's space.");
  return space;
}

const HEAD = { "x-pinecone-api-version": "2025-10" };

/** Finds past wants by meaning. Only the want's number comes back; what was said is read from our own database. */
export function openMemory(c: Config) {
  const index = c.pinecone && `${c.pinecone}/indexes/${c.pineconeIndex}`, records = (space: string) => `${index}/records/namespaces/${safeSpace(space)}`;
  const post = (url: string, body: string, type = "application/json", limit = 5000) => call("pinecone", index && url, { method: "POST", headers: { ...HEAD, "content-type": type }, body }, { limit });
  return {
    save: async (space: string, id: number, text: string): Promise<void> => {
      await post(`${records(space)}/upsert`, JSON.stringify({ _id: `r${id}`, text }), "application/x-ndjson");
    },
    find: async (space: string, text: string, most: number): Promise<number[]> => {
      const hits = dig((await post(`${records(space)}/search`, JSON.stringify({ query: { inputs: { text }, top_k: most }, fields: ["_id"] }), undefined, 1500)).json(), "result", "hits");
      if (!Array.isArray(hits)) throw new Down("pinecone", "broken");
      return hits.map((h) => /^r(\d+)$/.exec(String(dig(h, "_id")))?.[1]).filter((id) => id !== undefined).map(Number);
    },
    empty: async (space: string): Promise<void> => {
      try {
        await post(`${index}/vectors/delete`, JSON.stringify({ deleteAll: true, namespace: safeSpace(space) }));
      } catch (e) {
        if (!(e instanceof Down && e.status === 404)) throw e; // nothing was ever saved there
      }
    },
  };
}
export type Memory = ReturnType<typeof openMemory>;
