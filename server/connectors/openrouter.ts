import type { Config } from "../config.ts";
import { AI_LIMIT, type Brain } from "./gemini.ts";
import { call, dig, Down, sendJson } from "./http.ts";

export const openrouter = (c: Config, model: string): Brain => async ({ system, text, image }) => {
  const picture = image && { type: "image_url", image_url: { url: `data:${image.type};base64,${Buffer.from(image.data).toString("base64")}` } };
  const o = (await call("openrouter", c.openrouter && `${c.openrouter}/chat/completions`, sendJson({
    model, temperature: 0, max_tokens: 1500, reasoning: { enabled: false }, // thinking made it three times slower and no better
    messages: [{ role: "system", content: system }, { role: "user", content: picture ? [{ type: "text", text }, picture] : text }],
  }), AI_LIMIT)).json();
  const words = dig(o, "choices", 0, "message", "content");
  if (typeof words !== "string" || !words) throw new Down("openrouter", "broken");
  return words;
};
