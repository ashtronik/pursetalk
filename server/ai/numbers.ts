/** Finds every number in a sentence, in digits or in words. An amount from an AI only counts when it is one of these. */
export interface Found {
  /** What it can mean. "eleven fifty" is 11.50 or 1,150. Empty when it is a number we can't be sure how to read. */
  values: number[];
  raw: string;
  start: number;
  end: number;
}

const ONES: Record<string, number> = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").map((w, n) => [w, n]));
const TENS: Record<string, number> = Object.fromEntries("twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((w, n) => [w, (n + 2) * 10]));
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, grand: 1000, k: 1000, million: 1_000_000, m: 1_000_000 };
const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WORD = [...Object.keys(ONES), ...Object.keys(TENS), "hundred", "thousand", "million"].join("|");

/** Numbers that are never money: times, percentages, dates and lengths of time. They are blanked out first, keeping their length. */
const NOT_MONEY = [
  /\b\d{1,2}:\d{2}(?:\s*[ap]\.?m\b\.?)?/gi, /\b\d{1,2}\s*[ap]\.?m\b\.?/gi, /\b\d+(?:\.\d+)?\s*(?:%|per ?cent\b)/gi, /\b\d{4}-\d{2}-\d{2}\b/g,
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s*20\\d{2}\\b)?`, "gi"), new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b(?:,?\\s*20\\d{2}\\b)?`, "gi"),
  /\b\d+(?:st|nd|rd|th)\b/gi, new RegExp(`\\b(?:\\d+|${WORD})\\s+(?:minutes?|hours?|days?|nights?|weeks?|months?|years?)\\b`, "gi"),
];

const DIGITS = /(?<![\w.,])[$€£¥₦₹₵]?\s?(\d[\d.,]*\d|\d|\.\d+)(?:\s?(k|m|thousand|million|grand|hundred))?(?![\w%])/gi;
const WORDS = new RegExp(`\\b(?:a\\s+(?=hundred|thousand|million))?(?:${WORD})(?:(?:\\s+and\\s+|[\\s-]+)(?:${WORD}))*\\b`, "gi");
const CENTS = /^\s*(?:dollars?|euros?|pounds?|bucks)\s+(?:and\s+)?$/i;

function readDigits(t: string): number | null {
  if (/^(?:\d+|\d{1,3}(?:,\d{2,3})*,\d{3})(?:\.\d{1,2})?$|^\.\d{1,2}$/.test(t)) return Number(t.replaceAll(",", ""));
  return /^\d+,\d{1,2}$/.test(t) ? Number(t.replace(",", ".")) : null; // 11,50 as many countries write it; 10.000 could be ten or ten thousand
}

function readWords(text: string): number[] {
  const words = text.toLowerCase().split(/[\s-]+/).filter((w) => w !== "and" && w !== "a");
  let total = 0, part = 0, last = "";
  const groups: number[] = [];
  for (const w of words) {
    const kind = w in ONES ? "one" : w in TENS ? "ten" : "scale";
    if (kind === "scale") {
      if (w === "hundred") part = (part || 1) * 100;
      else {
        total += (part || 1) * SCALES[w]!;
        part = 0;
      }
    } else {
      const n = ONES[w] ?? TENS[w]!, fits = part % 100 === 0 || (part % 10 === 0 && part % 100 >= 20 && n < 10);
      if (!fits || (last === "one" && part % 100 !== 0)) {
        groups.push(total + part); // "eleven" and "fifty" are two numbers next to each other
        total = part = 0;
      }
      part += n;
    }
    last = kind;
  }
  groups.push(total + part);
  if (groups.length === 1) return [groups[0]!];
  const [big, small] = groups as [number, number];
  return groups.length === 2 && small >= 10 && small < 100 && big < 100 ? [big + small / 100, big * 100 + small] : [];
}

export function numbersIn(said: string): Found[] {
  const text = NOT_MONEY.reduce((t, r) => t.replace(r, (m) => "#".repeat(m.length)), said), found: Found[] = [];
  for (const m of text.matchAll(DIGITS)) {
    const n = readDigits(m[1]!), scale = SCALES[m[2]?.toLowerCase() ?? ""] ?? 1;
    found.push({ values: n === null ? [] : [Math.round(n * scale * 100) / 100], raw: m[0].trim(), start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(WORDS)) if (!found.some((f) => m.index < f.end && f.start < m.index + m[0].length)) found.push({ values: readWords(m[0]), raw: m[0], start: m.index, end: m.index + m[0].length });
  found.sort((a, b) => a.start - b.start);
  for (let i = 0; i + 1 < found.length; i++) {
    const a = found[i]!, b = found[i + 1]!, [whole] = a.values, [part] = b.values;
    if (whole !== undefined && part !== undefined && Number.isInteger(whole) && Number.isInteger(part) && part < 100 && CENTS.test(text.slice(a.end, b.start)) && /^\s*(?:cents?|pence|p)?\b/i.test(text.slice(b.end)) && (part >= 10 || /^\s*(?:cents?|pence)/i.test(text.slice(b.end))))
      found.splice(i, 2, { values: [whole + part / 100], raw: text.slice(a.start, b.end), start: a.start, end: b.end });
  }
  return found;
}

/** Hides account, card and phone numbers. An AI service must never see them. */
export const hide = (text: string): string => text.replace(/\+\d[\d -]{7,}\d|\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b|\b\d{4}(?:[ -]\d{4}){2,}\b|\d{8,}/g, "(number hidden)");
