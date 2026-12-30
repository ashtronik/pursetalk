import assert from "node:assert/strict";
import { test } from "node:test";

const kept = new Map<string, string>(), sent: string[] = [];
let answer: () => Response = () => Response.json({});
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  fetch: async (_: string, init: RequestInit) => {
    sent.push((JSON.parse(init.body as string) as { text: string }).text);
    await new Promise((go) => setTimeout(go, 5));
    return answer();
  },
});
const { outbox } = await import("../web/src/api.ts");
const fill = (...texts: string[]) => { outbox.clear(); sent.length = 0; for (const text of texts) assert.equal(outbox.add("/api/note", { text }), true); };

test("notes written offline all go out once and in order, also when two things ask for it at the same time", async () => {
  fill("one", "two", "three");
  await Promise.all([outbox.flush(), outbox.flush()]);
  assert.deepEqual([sent, outbox.size()], [["one", "two", "three"], 0]);
});

test("a note added while the others are going out is not lost", async () => {
  fill("one");
  const going = outbox.flush();
  outbox.add("/api/note", { text: "two" });
  await going;
  assert.deepEqual([sent, outbox.size()], [["one", "two"], 0]);
});

test("a busy server keeps them waiting; a refused one is dropped with its reason", async () => {
  fill("one", "two");
  answer = () => Response.json({ error: "ai-busy", say: "Busy." }, { status: 503 });
  await outbox.flush();
  assert.equal(outbox.size(), 2);
  answer = () => Response.json({ error: "bad-input", say: "No amount." }, { status: 400 });
  assert.deepEqual((await outbox.flush()).refused, ["No amount.", "No amount."]);
  assert.equal(outbox.size(), 0);
});
