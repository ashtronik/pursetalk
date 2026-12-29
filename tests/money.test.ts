import assert from "node:assert/strict";
import { test } from "node:test";
import { decimals, format, isCurrency, LARGEST_MAJOR, parse, relabel } from "../shared/money.ts";
import { randomFrom } from "./random.ts";

test("each currency has its own number of decimals", () => {
  assert.equal(decimals("USD"), 2);
  assert.equal(decimals("NGN"), 2);
  assert.equal(decimals("JPY"), 0);
  assert.equal(decimals("KWD"), 3);
});

test("only real currency codes are accepted", () => {
  for (const ok of ["USD", "NGN", "KES", "JPY"]) assert.equal(isCurrency(ok), true, ok);
  for (const bad of ["usd", "ZZZ", "", "US", "USDT", 5, null]) assert.equal(isCurrency(bad), false, String(bad));
});

test("amounts are written with the sign, commas and the right decimals", () => {
  const plain = (minor: number, currency: string) => format(minor, currency).replace(/\s/g, " ");
  assert.equal(plain(191200, "USD"), "$1,912.00");
  assert.equal(plain(-64, "USD"), "-$0.64");
  assert.equal(plain(0, "USD"), "$0.00");
  assert.equal(plain(5, "USD"), "$0.05");
  assert.equal(plain(3000, "JPY"), "¥3,000");
  assert.equal(plain(1500000, "NGN"), "₦15,000.00");
  assert.equal(plain(1234, "KWD"), "KWD 1.234");
  assert.equal(plain(100000, "KES"), "KSh 1,000.00");
});

test("a very large amount keeps every digit", () => {
  assert.equal(format(99999999999, "USD"), "$999,999,999.99");
  assert.equal(format(900719925474099, "USD"), "$9,007,199,254,740.99");
});

test("typed amounts are read the way people write them", () => {
  const cases: [string, string, number][] = [
    ["80", "USD", 8000], ["11.5", "USD", 1150], ["11.50", "USD", 1150], ["1,080.00", "USD", 108000], [" $ 1,000 ", "USD", 100000],
    ["₦15,000", "NGN", 1500000], ["KSh 250", "KES", 25000], ["3000", "JPY", 3000], ["¥3,000", "JPY", 3000], ["1.234", "KWD", 1234], [".50", "USD", 50], ["0.01", "USD", 1], ["1,50,000", "INR", 15000000],
  ];
  for (const [text, currency, minor] of cases) assert.equal(parse(text, currency), minor, `${text} ${currency}`);
});

test("anything unclear is refused, never guessed", () => {
  const bad: [string, string][] = [
    ["", "USD"], ["abc", "USD"], ["0", "USD"], ["0.00", "USD"], ["-5", "USD"], ["1.234", "USD"], ["1.5", "JPY"], ["1,50", "USD"], ["1.000,50", "USD"],
    ["1e5", "USD"], ["12 34", "USD"], ["5 or 6", "USD"], ["Infinity", "USD"], ["1000000000", "USD"], ["1..5", "USD"], ["5.", "USD"], ["$", "USD"], ["₦50", "USD"], ["$50", "NGN"], [",500", "USD"], ["1,,000", "USD"],
  ];
  for (const [text, currency] of bad) assert.equal(parse(text, currency), null, `"${text}" ${currency}`);
  assert.equal(parse(String(LARGEST_MAJOR), "USD"), LARGEST_MAJOR * 100);
});

test("what is shown can be typed back: 20,000 random amounts", () => {
  const r = randomFrom(20261229);
  let checked = 0;
  for (let n = 0; n < 20000; n++) {
    const currency = r.pick(["USD", "NGN", "JPY", "KWD", "EUR", "INR", "KES"]);
    const minor = r.whole(1, r.pick([99, 99999, 99999999, LARGEST_MAJOR]));
    if (parse(format(minor, currency), currency) === minor) checked++;
    else assert.fail(`${minor} ${currency} became ${format(minor, currency)}`);
  }
  assert.equal(checked, 20000);
});

test("changing the currency keeps the number and only changes its decimals", () => {
  assert.equal(relabel(3000, "USD", "JPY"), 30);
  assert.equal(relabel(30, "JPY", "USD"), 3000);
  assert.equal(relabel(1150, "USD", "KWD"), 11500);
  assert.equal(relabel(1150, "USD", "NGN"), 1150);
  assert.equal(relabel(1150, "USD", "JPY"), 12);
  assert.equal(relabel(-1150, "USD", "JPY"), -12);
  assert.equal(relabel(10, "USD", "JPY"), 1, "money that exists never turns into zero");
  assert.equal(relabel(0, "USD", "JPY"), 0);
});
