import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const HEAD = 1 + 12 + 16;

/** Locks a file with the person's own key (AES-256-GCM). `name` ties it to its place, so files can't be swapped. Without the key it can't be opened again. */
export function lock(key: Uint8Array, name: string, data: Uint8Array): Buffer {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name));
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}

export function unlock(key: Uint8Array, name: string, locked: Uint8Array): Buffer {
  const b = Buffer.from(locked);
  if (b.length < HEAD || b[0] !== 1) throw new Error("This file is damaged.");
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(1, 13)).setAAD(Buffer.from(name)).setAuthTag(b.subarray(13, HEAD));
  return Buffer.concat([d.update(b.subarray(HEAD)), d.final()]);
}
