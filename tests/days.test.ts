import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, daysBetween, isDay, isZone, localDay, monthLater } from "../shared/days.ts";

test("only real days are accepted", () => {
  for (const ok of ["2026-12-29", "2028-02-29"]) assert.equal(isDay(ok), true, ok);
  for (const bad of ["2027-02-29", "2026-13-01", "2026-1-1", "29/12/2026", "", "2026-12-29T00:00", null, 5]) assert.equal(isDay(bad), false, String(bad));
});

test("days are counted on the calendar, across new year, leap days and clock changes", () => {
  assert.equal(daysBetween("2026-12-29", "2027-01-15"), 17);
  assert.equal(daysBetween("2027-01-15", "2026-12-29"), -17);
  assert.equal(daysBetween("2028-02-28", "2028-03-01"), 2);
  assert.equal(daysBetween("2027-03-27", "2027-03-29"), 2, "the clocks change in between");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
});

test("a monthly date on the 31st uses the last day of short months, then goes back to the 31st", () => {
  assert.equal(monthLater("2027-01-31", 1), "2027-02-28");
  assert.equal(monthLater("2027-01-31", 2), "2027-03-31");
  assert.equal(monthLater("2027-01-31", 3), "2027-04-30");
  assert.equal(monthLater("2027-12-15", 1), "2028-01-15");
  assert.equal(monthLater("2028-01-30", 1), "2028-02-29");
  assert.equal(monthLater("2026-12-01", 0), "2026-12-01");
  assert.equal(monthLater("2026-12-05", 25), "2029-01-05");
});

test("the day is the user's own day, not the server's", () => {
  const at = Date.UTC(2026, 11, 29, 23, 30);
  assert.equal(localDay(at, "UTC"), "2026-12-29");
  assert.equal(localDay(at, "Africa/Lagos"), "2026-12-30");
  assert.equal(localDay(at, "America/Los_Angeles"), "2026-12-29");
  assert.equal(localDay(at, "Pacific/Kiritimati"), "2026-12-30");
  assert.equal(localDay(Date.UTC(2026, 11, 29, 23, 0), "Africa/Lagos"), "2026-12-30", "exactly midnight");
  assert.equal(localDay(Date.UTC(2026, 11, 29, 22, 59, 59), "Africa/Lagos"), "2026-12-29");
});

test("only real time zones are accepted", () => {
  for (const ok of ["Africa/Lagos", "UTC", "America/New_York"]) assert.equal(isZone(ok), true, ok);
  for (const bad of ["Mars/Base", "", null, 5]) assert.equal(isZone(bad), false, String(bad));
});
