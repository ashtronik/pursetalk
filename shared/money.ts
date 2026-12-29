/** Money is always a whole number of the currency's smallest unit (cents, kobo, yen). Never a decimal number. */

const known = new Set(Intl.supportedValuesOf("currency"));
const places = new Map<string, number>();
const writers = new Map<string, Intl.NumberFormat>();
/** Signs people use every day that the built-in list leaves as a code. */
const SIGNS: Record<string, string> = { KES: "KSh" };

/** The largest whole amount a person can enter. It keeps every sum far inside the safe number range. */
export const LARGEST_MAJOR = 999_999_999;

export const isCurrency = (code: unknown): code is string => typeof code === "string" && known.has(code);

/** How many decimals a currency has: 2 for dollars and naira, 0 for yen, 3 for Kuwaiti dinar. */
export function decimals(currency: string): number {
  let n = places.get(currency);
  if (n === undefined) {
    n = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    places.set(currency, n);
  }
  return n;
}

function writer(currency: string): Intl.NumberFormat {
  let w = writers.get(currency);
  if (!w) {
    w = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" });
    writers.set(currency, w);
  }
  return w;
}

/** 191200 in USD becomes "$1,912.00". The number goes in as text, so large amounts keep every digit. */
export function format(minor: number, currency: string): string {
  const d = decimals(currency), digits = String(Math.abs(minor)).padStart(d + 1, "0");
  const text = `${minor < 0 ? "-" : ""}${digits.slice(0, digits.length - d)}${d ? "." + digits.slice(-d) : ""}`;
  const out = writer(currency).format(text as `${number}`), sign = SIGNS[currency];
  return sign ? out.replace(currency, sign) : out;
}

const signOf = (currency: string) => SIGNS[currency] ?? writer(currency).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;

/**
 * Reads an amount a person typed. Returns null for anything unclear, so the form can ask instead of guessing:
 * another currency's sign, too many decimals, a comma in an odd place, zero, or a number that is too large.
 */
export function parse(text: string, currency: string): number | null {
  const d = decimals(currency);
  let t = text.trim();
  for (const mark of [signOf(currency), currency]) if (t.startsWith(mark)) t = t.slice(mark.length).trim();
  const m = /^(\d{1,3}(?:,\d{2,3})*,\d{3}|\d*)(?:\.(\d+))?$/.exec(t);
  const cents = m?.[2] ?? "", major = (m?.[1] ?? "").replaceAll(",", "");
  if (!m || (!major && !cents) || cents.length > d) return null;
  const minor = Number(major || "0") * 10 ** d + Number(cents.padEnd(d, "0") || "0");
  return minor > 0 && minor <= LARGEST_MAJOR * 10 ** d ? minor : null;
}

/** The same number in another currency: 30.00 dollars becomes 30 yen. It changes the label, it doesn't exchange money. */
export function relabel(minor: number, from: string, to: string): number {
  const shift = decimals(to) - decimals(from);
  if (shift >= 0) return minor * 10 ** shift;
  if (minor === 0) return 0;
  return Math.sign(minor) * Math.max(1, Math.round(Math.abs(minor) / 10 ** -shift));
}
