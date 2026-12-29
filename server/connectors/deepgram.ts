import type { Config } from "../config.ts";
import { call, dig, Down } from "./http.ts";

/** Bytes in one second of the sound we ask for. */
const SECOND = 48_000 / 8;
/** Nobody speaks this many letters in a second, so a shorter clip has lost its end. */
const FASTEST = 24;

export async function hear(c: Config, sound: Uint8Array, type: string, names: string[]): Promise<{ text: string; seconds: number }> {
  const q = new URLSearchParams({ model: "nova-3", smart_format: "true", language: "en" });
  for (const n of names.slice(0, 40)) q.append("keyterm", n);
  const o = (await call("deepgram", c.deepgram && `${c.deepgram}/v1/listen?${String(q).replaceAll("+", "%20")}`, { method: "POST", headers: { "content-type": type }, body: Buffer.from(sound) }, { limit: 15_000 })).json();
  const text = dig(o, "results", "channels", 0, "alternatives", 0, "transcript"), seconds = dig(o, "metadata", "duration");
  if (typeof text !== "string") throw new Down("deepgram", "broken");
  return { text: text.trim(), seconds: typeof seconds === "number" ? seconds : 0 };
}

/** One sentence as an MP3. Deepgram sometimes sends a clip that stops early and calls it a success, so its length is checked. */
export async function speak(c: Config, text: string): Promise<Buffer> {
  for (let n = 0; n < 2; n++) {
    const { bytes } = await call("deepgram", c.deepgram && `${c.deepgram}/v1/speak?model=aura-2-thalia-en&encoding=mp3&bit_rate=48000`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }, { limit: 10_000 });
    if (bytes.length / SECOND >= text.length / FASTEST) return bytes;
  }
  throw new Down("deepgram", "broken");
}
