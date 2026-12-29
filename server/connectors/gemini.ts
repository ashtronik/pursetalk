import type { Config } from "../config.ts";
import { call, dig, Down, sendJson } from "./http.ts";

export interface Question {
  system: string;
  text: string;
  image?: { type: string; data: Uint8Array };
}
/** Asks an AI and returns its raw words. Nothing in them is trusted until our own code has checked it. */
export type Brain = (q: Question) => Promise<string>;

/** Two right answers in twelve took about 7 seconds, so 8 is the limit for one AI. */
export const AI_LIMIT = { limit: 8000, tries: 1 }; // the chain itself decides about a second try, because each one counts

export const gemini = (c: Config, model: string): Brain => async ({ system, text, image }) => {
  const parts: unknown[] = [{ text }];
  if (image) parts.push({ inlineData: { mimeType: image.type, data: Buffer.from(image.data).toString("base64") } });
  const o = (await call("gemini", c.gemini && `${c.gemini}/v1beta/models/${model}:generateContent`, sendJson({
    systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0, maxOutputTokens: 1500, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "minimal" } },
  }), AI_LIMIT)).json();
  const said = dig(o, "candidates", 0, "content", "parts");
  const words = Array.isArray(said) ? said.filter((p) => !dig(p, "thought")).map((p) => dig(p, "text")).filter((x) => typeof x === "string").join("") : "";
  if (!words) throw new Down("gemini", "broken");
  return words;
};
