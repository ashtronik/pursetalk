import { aloud } from "../ai/say.ts";
import type { Config } from "../config.ts";
import { speak } from "../connectors/deepgram.ts";
import { Down } from "../connectors/http.ts";
import type { Message } from "../db/store.ts";

const KEEP = 300;

/** Spoken sentences. All of a reply is asked for at once, so the first is ready in about a second and the rest follow. */
export class Voice {
  private readonly clips = new Map<string, Promise<Buffer>>();
  private readonly c: Config;
  constructor(c: Config) {
    this.c = c;
  }

  /** `may` says if this visitor can still have new speech. A sentence that is already here costs nothing. */
  clip(line: string, currency: string, may: () => boolean): Promise<Buffer> {
    const text = aloud(line, currency);
    let clip = this.clips.get(text);
    if (!clip) {
      if (!may()) return Promise.reject(new Down("deepgram", "busy"));
      clip = speak(this.c, text);
      this.clips.set(text, clip);
      clip.catch(() => this.clips.delete(text));
      if (this.clips.size > KEEP) this.clips.delete(this.clips.keys().next().value!);
    }
    return clip;
  }

  /** Starts on a reply before the browser asks for it. */
  warm(m: Message, currency: string, may: () => boolean): void {
    for (const line of m.data.lines) this.clip(line, currency, may).catch((e: unknown) => console.warn(`No voice this time: ${e instanceof Error ? e.message : "unknown"}`));
  }
}
