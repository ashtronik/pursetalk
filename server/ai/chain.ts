import { localDay } from "../../shared/days.ts";
import type { Config } from "../config.ts";
import { gemini, type Brain, type Question } from "../connectors/gemini.ts";
import { Down } from "../connectors/http.ts";
import { openrouter } from "../connectors/openrouter.ts";
import type { Meter } from "./meter.ts";
import { Nonsense } from "./note.ts";

/** No AI could answer. The app then offers the typed form, which needs none. */
export class AiBusy extends Error {
  constructor() {
    super("Every AI is busy or used up.");
  }
}

export interface Provider {
  name: string;
  brain: Brain;
  /** Google's free plan may not be used for people in the EEA, the UK and Switzerland. */
  google: boolean;
  /** Providers with the same counter share one daily limit. */
  counter: string;
  perDay: number;
  perMinute: number;
  /** Where the provider's day starts at midnight. */
  zone: string;
}

/** Free limits, checked Dec 29, 2026: Gemini 500 a day and 15 a minute for each model, OpenRouter 50 a day in all. We stop a little earlier. */
export function providers(c: Config): Provider[] {
  const pacific = "America/Los_Angeles", g = (model: string, perDay: number, perMinute: number): Provider => ({ name: model, brain: gemini(c, model), google: true, counter: model, perDay, perMinute, zone: pacific });
  const o = (model: string): Provider => ({ name: model, brain: openrouter(c, model), google: false, counter: "openrouter", perDay: 45, perMinute: 18, zone: "UTC" });
  return [
    ...(c.gemini ? [g("gemini-3.5-flash-lite", 450, 14), g("gemini-3.1-flash-lite", 450, 14)] : []),
    ...(c.openrouter ? [o("nvidia/nemotron-3.5-super-vl:free"), o("particle-ai/particle-1:free")] : []),
    ...(c.gemini ? [g("gemma-4-26b-a4b-it", 1000, 25)] : []), // often busy, so it comes last
  ];
}

/** Asks one AI after another until one gives an answer our own checks accept. */
export class Chain {
  private readonly list: Provider[];
  private readonly meter: Meter;
  private readonly clock: () => number;
  private readonly pause: number;
  private readonly recent = new Map<string, number[]>();
  /** An AI that just failed is left alone for a moment, so the next person doesn't wait for it too. */
  private readonly resting = new Map<string, number>();

  constructor(list: Provider[], meter: Meter, clock: () => number = Date.now, pause = 400) {
    this.list = list;
    this.meter = meter;
    this.clock = clock;
    this.pause = pause;
  }

  /** `accept` turns raw words into a result, or throws Nonsense, and then the next AI is asked. */
  async ask<T>(q: Question, withoutGoogle: boolean, accept: (said: string) => T): Promise<{ value: T; by: string }> {
    const may = this.list.filter((p) => !(withoutGoogle && p.google)), awake = may.filter((p) => (this.resting.get(p.name) ?? 0) <= this.clock());
    for (const p of [...awake, ...may.filter((x) => !awake.includes(x))]) {
      for (let n = 0; n < 2 && this.allowed(p); n++) {
        try {
          return { value: accept(await p.brain(q)), by: p.name };
        } catch (e) {
          if (!(e instanceof Down) && !(e instanceof Nonsense)) throw e;
          console.warn(`${p.name}: ${e.message}`);
          if (e instanceof Down && e.kind === "busy" && n === 0) {
            await new Promise((go) => setTimeout(go, this.pause));
            continue;
          }
          if (e instanceof Down) this.resting.set(p.name, this.clock() + 30_000);
          break;
        }
      }
    }
    throw new AiBusy();
  }

  private allowed(p: Provider): boolean {
    const now = this.clock(), last = (this.recent.get(p.counter) ?? []).filter((t) => t > now - 60_000);
    if (last.length >= p.perMinute || !this.meter.take(localDay(now, p.zone), p.counter, p.perDay)) return false;
    this.recent.set(p.counter, [...last, now]);
    return true;
  }
}
